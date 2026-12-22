const { google } = require('googleapis');
const crypto = require('crypto');
const Organization = require('../models/Organization');
const Lead = require('../models/Lead');
const User = require('../models/User');
const drive = require('./googleDrive.service');
const { createNotification } = require('./notification.service');
const { LEAD_SOURCES, LEAD_STATUS } = require('../utils/constants');
const logger = require('../utils/logger');
const { findLeadByPhone } = require('./leadContact.service');

// Only treat commercial manufacturing requests as leads. A generic "price",
// "order" or system alert must never turn a vendor such as DigitalOcean into a
// client record.
const MANUFACTURING_INTENT = /\b(third[ -]?party|contract manufacturing|private label|white label|toll manufacturing|oem|odm|custom formulation|cosmetic(?:s)? manufacturing|manufacture(?:r|ing)?)\b/i;
const COMMERCIAL_INTENT = /\b(enquir|inquir|quote|quotation|price|pricing|sample|bulk|wholesale|moq|require|interested)\b/i;
const PRODUCT_CONTEXT = /\b(cosmetic|skincare|skin care|beauty|personal care|serum|cream|face ?wash|lotion|shampoo|soap|hair ?care|product line|brand)\b/i;
const EXCLUDED_SENDER = /(?:digitalocean|amazonaws|cloudflare|googleusercontent|mailer-daemon|no-?reply|notification|newsletter|\bcmpl\b)/i;
// A message can mention manufacturing without being a customer enquiry (for
// example a vendor invoice, compliance update, delivery notice or internal
// report).  Import a CRM lead only when the sender is clearly asking Backero
// for commercial help, not merely discussing an operational subject.
const OPERATIONAL_OR_VENDOR_INTENT = /\b(invoice|purchase order|\bpo\b|payment|settlement|dispatch|shipment|delivery|tracking|compliance|licen[cs]e|gst|renewal|tender|job|resume|interview|attendance|payroll|server|hosting|cloud|security|alert|failure|otp|statement)\b/i;
const CLIENT_REQUEST = /\b(i(?:'m| am)?|we(?:'re| are)?|our (?:company|brand|business)|looking for|need|require|want|interested|would like|please (?:share|send|quote)|can you|kindly)\b/i;
const decode = (value = '') => Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const header = (headers, name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
const emailFrom = (value) => (String(value).match(/<([^>]+)>/)?.[1] || String(value)).trim().toLowerCase();
const displayName = (value) => String(value).replace(/<[^>]+>/, '').replace(/["']/g, '').trim();
const findText = (part) => {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) return decode(part.body.data);
  for (const child of part.parts || []) { const hit = findText(child); if (hit) return hit; }
  return '';
};
const phoneFrom = (text) => String(text).match(/(?:\+91[\s-]?)?[6-9]\d{9}\b/)?.[0]?.replace(/[^\d+]/g, '') || '';
const safeBody = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 5000);

function looksLikeLead({ subject, body, from }) {
  const text = `${subject} ${body}`;
  if (!from || EXCLUDED_SENDER.test(from)) return false;
  if (OPERATIONAL_OR_VENDOR_INTENT.test(text)) return false;
  if (!CLIENT_REQUEST.test(text)) return false;
  return (MANUFACTURING_INTENT.test(text) && COMMERCIAL_INTENT.test(text))
    || (COMMERCIAL_INTENT.test(text) && PRODUCT_CONTEXT.test(text));
}

function queryTopic(text) {
  if (/\b(price|pricing|quote|quotation|moq|cost)\b/i.test(text)) return 'Pricing';
  if (/\b(packaging|bottle|label|carton)\b/i.test(text)) return 'Packaging';
  if (/\b(formula|formulation|ingredient|custom)\b/i.test(text)) return 'Formula';
  if (/\b(product|serum|cream|face ?wash|shampoo|soap|lotion)\b/i.test(text)) return 'Product';
  return 'General';
}

// Copy the customer's exact enquiry into the real Q&A collection, not merely
// a CRM note. This keeps Sales/Production's existing Q&A screen as the single
// place to answer email questions, while the Gmail message ID makes it safe to
// poll and retry indefinitely.
async function addEmailQuestion({ organization, lead, subject, body, from, messageId, happenedAt }) {
  if (!organization.createdBy || !body) return;
  const ProductionQuery = require('../models/ProductionQuery');
  const exists = await ProductionQuery.exists({ organizationId: organization._id, gmailMessageId: messageId });
  if (exists) return;
  await ProductionQuery.create({
    organizationId: organization._id,
    leadId: lead._id,
    leadName: lead.name,
    raisedBy: organization.createdBy,
    assignedTo: lead.inCharge || lead.assignedTo || undefined,
    title: subject.slice(0, 220),
    description: `Email enquiry from ${from}\n\n${body}`,
    askedVia: 'Email',
    topic: queryTopic(`${subject}\n${body}`),
    gmailMessageId: messageId,
    createdAt: happenedAt,
    updatedAt: happenedAt,
  });
}

async function syncEmailLeadsForOrg(organization, io, { manual = false } = {}) {
  if (!organization?.emailLeadSync?.enabled) return { skipped: true, reason: 'Inbox is not connected' };
  const auth = await drive.getAuthorizedClient();
  if (!auth) throw new Error('Google account needs reconnecting');
  const gmail = google.gmail({ version: 'v1', auth });
  const after = organization.emailLeadSync.lastSyncedAt || new Date(Date.now() - 24 * 60 * 60 * 1000);
  const query = `in:inbox after:${Math.floor(after.getTime() / 1000)} -category:promotions -category:social -category:updates -label:spam -label:trash`;
  const list = await gmail.users.messages.list({ userId: 'me', q: query, maxResults: manual ? 100 : 30 });
  let created = 0; let updated = 0; let ignored = 0;
  for (const item of list.data.messages || []) {
    const duplicate = await Lead.exists({ organizationId: organization._id, 'communicationLogs.gmailMessageId': item.id });
    if (duplicate) continue;
    const { data } = await gmail.users.messages.get({ userId: 'me', id: item.id, format: 'full' });
    const fromHeader = header(data.payload?.headers || [], 'from');
    const from = emailFrom(fromHeader);
    const subject = header(data.payload?.headers || [], 'subject') || '(No subject)';
    const body = safeBody(findText(data.payload) || data.snippet);
    if (!looksLikeLead({ subject, body, from })) { ignored++; continue; }
    const happenedAt = data.internalDate ? new Date(Number(data.internalDate)) : new Date();
    const log = { type: 'email', title: subject.slice(0, 220), content: `From: ${fromHeader}\n\n${body}`, happenedAt, gmailMessageId: item.id };
    const extractedPhone = phoneFrom(`${subject}\n${body}`);
    // An email address can change, but a confirmed mobile number must still
    // resolve to the one existing client instead of creating a second record.
    let lead = await Lead.findOne({ organizationId: organization._id, email: from })
      || (extractedPhone ? await findLeadByPhone(organization._id, extractedPhone) : null);
    if (lead) {
      // A customer email is valuable activity, but it is not a CRO follow-up.
      // Do not update lastContactedAt here: doing so makes an untouched lead
      // disappear from first-contact and overdue-follow-up monitoring.
      lead.communicationLogs.push(log); lead.lastInboundAt = happenedAt; await lead.save();
      await addEmailQuestion({ organization, lead, subject, body, from: fromHeader, messageId: item.id, happenedAt });
      updated++; continue;
    }
    const phone = extractedPhone || `email:${crypto.createHash('sha256').update(from).digest('hex').slice(0, 12)}`;
    const assignee = await User.findOne({ organizationId: organization._id, department: 'Sales', isActive: true }).sort({ createdAt: 1 });
    lead = await Lead.create({
      organizationId: organization._id,
      name: displayName(fromHeader) || from.split('@')[0], email: from, phone,
      source: LEAD_SOURCES.EMAIL, sourceDetails: `Gmail: ${subject.slice(0, 180)}`,
      status: LEAD_STATUS.NEW, assignedTo: assignee?._id, assignedBy: assignee ? organization.createdBy : undefined,
      assignedAt: assignee ? new Date() : undefined, communicationLogs: [log], lastInboundAt: happenedAt,
    });
    await addEmailQuestion({ organization, lead, subject, body, from: fromHeader, messageId: item.id, happenedAt });
    // A qualified email lead needs cross-functional visibility immediately:
    // the assigned CRO owns first response, while Production and Admin can
    // assess feasibility/capacity without waiting for a manual escalation.
    const [productionManagers, admins] = await Promise.all([
      User.find({ organizationId: organization._id, department: 'Production', role: { $in: ['manager', 'admin'] }, isActive: true }).select('_id'),
      User.find({ organizationId: organization._id, role: { $in: ['super_admin', 'chairman', 'founder', 'admin'] }, isActive: true }).select('_id'),
    ]);
    const recipientIds = [...new Set([
      assignee?._id,
      ...productionManagers.map((user) => user._id),
      ...admins.map((user) => user._id),
    ].filter(Boolean).map(String))];
    await Promise.all(recipientIds.map((recipient) => createNotification({
      organizationId: organization._id,
      recipient,
      title: 'New qualified email lead',
      message: `${lead.name} wrote: ${subject.slice(0, 100)}`,
      type: 'crm',
      priority: 'medium',
      actionUrl: `/crm/leads/${lead._id}`,
      reference: { model: 'Lead', id: lead._id },
      channels: { inApp: true, whatsapp: true },
    }, io)));
    created++;
  }
  const result = { processed: (list.data.messages || []).length, created, updated, ignored, syncedAt: new Date() };
  await Organization.updateOne({ _id: organization._id }, { $set: { 'emailLeadSync.lastSyncedAt': result.syncedAt, 'emailLeadSync.lastSyncResult': result, 'emailLeadSync.lastError': null } });
  return result;
}

async function syncAllEmailLeadInboxes(io) {
  const orgs = await Organization.find({ 'emailLeadSync.enabled': true });
  for (const org of orgs) {
    try { await syncEmailLeadsForOrg(org, io); }
    catch (error) { await Organization.updateOne({ _id: org._id }, { $set: { 'emailLeadSync.lastError': error.message } }); logger.warn(`[Email lead sync] ${org._id}: ${error.message}`); }
  }
}

module.exports = { syncEmailLeadsForOrg, syncAllEmailLeadInboxes };
