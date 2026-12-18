const Lead = require('../models/Lead');
const logger = require('../utils/logger');
const { sendActiveClientStageUpdate } = require('./whatsappCloud.service');

const IST_DATE = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

function phoneFor(lead) {
  return lead.whatsapp || lead.phone;
}

function latestClientUpdate(lead) {
  return lead.lastUpdateText
    || [...(lead.communicationLogs || [])].reverse().find((entry) => ['call', 'whatsapp', 'email', 'meeting'].includes(entry.type))?.content
    || 'We have received your enquiry and our team is reviewing the next step.';
}

function hasFreshActivity(lead) {
  // Do not use document.updatedAt here: saving our own nurture audit would
  // otherwise look like fresh client activity and produce a message every day.
  const activityAt = lead.lastUpdateAt || lead.lastContactedAt || lead.createdAt;
  return !lead.clientNurture?.lastActivityAtMessage || new Date(activityAt) > new Date(lead.clientNurture.lastActivityAtMessage);
}

async function sendClientNurture(lead, { kind = 'update' } = {}) {
  const nurture = lead.clientNurture || {};
  const phone = phoneFor(lead);
  if (!phone || !nurture.whatsappOptedIn || nurture.optedOutAt) return { skipped: true, reason: 'No opted-in WhatsApp contact' };
  const today = IST_DATE();
  if (kind !== 'milestone' && nurture.lastMessageDay === today) return { skipped: true, reason: 'Daily limit reached' };
  if (kind !== 'welcome' && !hasFreshActivity(lead)) return { skipped: true, reason: 'No new client update' };

  const summary = latestClientUpdate(lead).replace(/\s+/g, ' ').trim().slice(0, 500);
  const sent = await sendActiveClientStageUpdate(phone, {
    name: lead.preferredName || lead.name,
    stage: kind === 'welcome' ? 'New Enquiry' : lead.status,
    lastUpdate: kind === 'welcome'
      ? `${summary} We look forward to helping you.`
      : `Today we discussed: ${summary} Next, our team will share the next update shortly.`,
  });
  if (!sent) return { skipped: true, reason: 'WhatsApp template was not sent' };

  const now = new Date();
  lead.clientNurture = {
    ...nurture,
    lastMessageAt: now,
    lastMessageDay: today,
    lastActivityAtMessage: lead.lastUpdateAt || lead.lastContactedAt || lead.createdAt,
    ...(kind === 'welcome' ? { welcomeSentAt: now } : {}),
  };
  lead.communicationLogs.push({ type: 'whatsapp', title: kind === 'welcome' ? 'Client welcome sent' : 'Client progress update sent', content: summary, happenedAt: now });
  await lead.save();
  return { sent: true };
}

async function sendWelcomeAfterOptIn(lead) {
  if (lead.clientNurture?.welcomeSentAt) return { skipped: true, reason: 'Welcome already sent' };
  return sendClientNurture(lead, { kind: 'welcome' });
}

async function runClientNurture() {
  const leads = await Lead.find({
    'clientNurture.whatsappOptedIn': true,
    'clientNurture.optedOutAt': { $exists: false },
    status: { $nin: ['Lost', 'Dispatched'] },
  }).limit(250);
  let sent = 0; let skipped = 0;
  for (const lead of leads) {
    try {
      const result = await sendClientNurture(lead);
      if (result.sent) sent++; else skipped++;
    } catch (error) { logger.warn(`[Client nurture] ${lead._id}: ${error.message}`); }
  }
  return { sent, skipped };
}

module.exports = { sendClientNurture, sendWelcomeAfterOptIn, runClientNurture };
