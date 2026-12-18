const { google } = require('googleapis');
const crypto = require('crypto');
const Organization = require('../models/Organization');
const Lead = require('../models/Lead');
const User = require('../models/User');
const drive = require('./googleDrive.service');
const { createNotification } = require('./notification.service');
const { LEAD_SOURCES, LEAD_STATUS } = require('../utils/constants');
const logger = require('../utils/logger');

const LEAD_WORDS = /\b(enquir|inquir|quote|quotation|price|pricing|sample|manufactur|private label|bulk|wholesale|product|order|catalog|require|interested|moq)\b/i;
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
  if (!from || /(?:no-?reply|mailer-daemon|notification|newsletter)/i.test(from)) return false;
  return LEAD_WORDS.test(text) || !!phoneFrom(text);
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
    let lead = await Lead.findOne({ organizationId: organization._id, email: from });
    if (lead) {
      lead.communicationLogs.push(log); lead.lastContactedAt = happenedAt; await lead.save(); updated++; continue;
    }
    const phone = phoneFrom(`${subject}\n${body}`) || `email:${crypto.createHash('sha256').update(from).digest('hex').slice(0, 12)}`;
    const assignee = await User.findOne({ organizationId: organization._id, department: 'Sales', isActive: true }).sort({ createdAt: 1 });
    lead = await Lead.create({
      organizationId: organization._id,
      name: displayName(fromHeader) || from.split('@')[0], email: from, phone,
      source: LEAD_SOURCES.EMAIL, sourceDetails: `Gmail: ${subject.slice(0, 180)}`,
      status: LEAD_STATUS.NEW, assignedTo: assignee?._id, assignedBy: assignee ? organization.createdBy : undefined,
      assignedAt: assignee ? new Date() : undefined, communicationLogs: [log], lastContactedAt: happenedAt,
    });
    if (assignee) await createNotification({ organizationId: organization._id, recipient: assignee._id, title: 'New email lead', message: `${lead.name} wrote: ${subject.slice(0, 100)}`, type: 'crm', priority: 'medium', actionUrl: `/crm/leads/${lead._id}`, reference: { model: 'Lead', id: lead._id }, channels: { inApp: true, whatsapp: true } }, io);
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
