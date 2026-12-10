const crypto = require('crypto');
const User = require('../models/User');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const Task = require('../models/Task');
const Document = require('../models/Document');
const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const WhatsAppOperation = require('../models/WhatsAppOperation');
const whatsappCloud = require('./whatsappCloud.service');
const localFileStorage = require('./localFileStorage.service');
const googleDrive = require('./googleDrive.service');
const logger = require('../utils/logger');

const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const nameOf = (user) => [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
const words = (value) => String(value || '').toLowerCase();
const todayInIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function enabledAdminNumbers() {
  return (process.env.WHATSAPP_OPERATIONS_ADMIN_NUMBERS || '').split(',').map(normalizePhone).filter(Boolean);
}

// ── Fuzzy name matching ──────────────────────────────────────────────────────
// Admins type names from memory on a phone keyboard ("Surya" for an employee
// actually stored as "Suriya Priya M") — a naive exact-substring check misses
// these constantly. This tokenizes the message, lets each candidate's
// significant name tokens (first name only for Users — that's how people are
// actually addressed casually; last-name initials like "M" are dropped as
// non-significant) claim the closest unclaimed message token within a small
// edit-distance tolerance, and greedily resolves conflicts (e.g. "Priya" could
// mean either "Priya Singh" or part of "Suriya Priya M") by preferring the
// globally most exact match first, then consuming that token so a second,
// looser candidate can't also claim it.
function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length; const n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], curr[j - 1]);
    }
    prev = curr;
  }
  return prev[n];
}

function tokenizeWithPositions(text) {
  return [...words(text).matchAll(/[a-z0-9]+/g)].map((m) => ({ token: m[0], index: m.index }));
}

function significantTokens(name) {
  return words(name).split(/[^a-z0-9]+/).filter((token) => token.length > 1);
}

function toleranceFor(len) {
  return len <= 4 ? 0 : len <= 7 ? 1 : 2;
}

function bestAvailableMatch(nameToken, messageTokens, used) {
  let best = null;
  for (const entry of messageTokens) {
    if (used.has(entry.index)) continue;
    const tolerance = toleranceFor(Math.max(nameToken.length, entry.token.length));
    const distance = levenshtein(nameToken, entry.token);
    if (distance <= tolerance && (!best || distance < best.distance)) best = { ...entry, distance };
  }
  return best;
}

/** Greedily resolves which of `entries` (each `{ ref, nameTokens }`) are
 * mentioned in `text`, requiring every one of a candidate's nameTokens to
 * claim a distinct message token. Returns `ref`s ordered by where they first
 * appear in the text (leftmost = first mentioned = primary owner). */
function resolveMentions(entries, text) {
  const messageTokens = tokenizeWithPositions(text);
  const used = new Set();
  const picked = [];
  const remaining = entries.filter((entry) => entry.nameTokens.length > 0);

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let best = null;
    for (const entry of remaining) {
      if (picked.some((p) => p.entry === entry)) continue;
      const matches = [];
      let totalDistance = 0;
      let ok = true;
      for (const nameToken of entry.nameTokens) {
        const match = bestAvailableMatch(nameToken, messageTokens, used);
        if (!match) { ok = false; break; }
        matches.push(match);
        totalDistance += match.distance;
      }
      if (!ok) continue;
      const avgDistance = totalDistance / entry.nameTokens.length;
      if (!best || avgDistance < best.avgDistance || (avgDistance === best.avgDistance && entry.nameTokens.length < best.entry.nameTokens.length)) {
        best = { entry, matches, avgDistance, firstIndex: Math.min(...matches.map((m) => m.index)) };
      }
    }
    if (!best) break;
    best.matches.forEach((m) => used.add(m.index));
    picked.push(best);
  }

  return picked.sort((a, b) => a.firstIndex - b.firstIndex).map((p) => p.entry.ref);
}

async function reply(phone, text) {
  const delivered = await whatsappCloud.sendText(phone, text);
  if (!delivered) logger.warn(`[WA Operations] Reply not delivered to ${phone} — check WhatsApp Cloud API credentials`);
}

async function attendanceAnswer(orgId, text) {
  const start = new Date(`${todayInIST()}T00:00:00+05:30`);
  const end = new Date(`${todayInIST()}T23:59:59.999+05:30`);
  const [employees, rows] = await Promise.all([
    Employee.find({ organizationId: orgId, deletedAt: null }).select('_id fullName').lean(),
    Attendance.find({ organizationId: orgId, attendanceDate: { $gte: start, $lte: end } }).select('employeeId status').lean(),
  ]);
  const byEmployee = new Map(rows.map((row) => [String(row.employeeId), row]));
  if (/\blate\b/.test(words(text))) {
    const late = employees.filter((employee) => /late/i.test(byEmployee.get(String(employee._id))?.status || '')).map((employee) => employee.fullName);
    return late.length ? `Late today (${late.length}): ${late.join(', ')}.` : 'No late employees are recorded today.';
  }
  const [person] = resolveMentions(employees.map((employee) => ({ ref: employee, nameTokens: significantTokens(employee.fullName) })), text);
  if (person) return `${person.fullName}: ${byEmployee.get(String(person._id))?.status || 'no attendance record'} today.`;
  const present = rows.filter((row) => /present|late|half/i.test(row.status || '')).length;
  return `Attendance today: ${present} present/late records out of ${employees.length} active employees.`;
}

// Each marketplace-automation platform writes its own overview shape (see
// MarketflowSnapshot.js's comment) — there's no common "orders" field across
// them, so each needs its own extraction instead of one generic key lookup.
const PLATFORM_TITLE = { amazon: 'Amazon', flipkart: 'Flipkart', meesho: 'Meesho', snapdeal: 'Snapdeal' };
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
function extractOrdersSummary(platform, data) {
  if (!data) return null;
  if (platform === 'amazon') {
    const p = data.platforms?.amazon_in;
    if (!p || p.orders == null) return null;
    return `orders today: ${p.orders} (revenue ${inr(p.revenue)})`;
  }
  if (platform === 'flipkart') {
    const home = data.account_metrics?.home;
    if (!home || home.new_orders == null) return null;
    return `new orders today: ${home.new_orders} (sales ${inr(home.sales_today)})`;
  }
  if (platform === 'snapdeal') {
    const panel = data.panel;
    if (!panel || panel.orders_booked == null) return null;
    return `orders booked today: ${panel.orders_booked} (processed ${panel.orders_processed ?? '—'}, returned ${panel.orders_returned ?? '—'})`;
  }
  if (platform === 'meesho') {
    // Meesho's scraper only exposes a 7-day rollup, not a true daily figure —
    // say so rather than mislabeling it as "today".
    const kpis = data.kpis;
    if (!kpis || kpis.orders_7d == null) return null;
    return `orders in the last 7 days: ${kpis.orders_7d} (${kpis.live ?? '—'} live listings)`;
  }
  return null;
}

async function marketplaceAnswer(text) {
  const platform = ['amazon', 'flipkart', 'meesho', 'snapdeal'].find((item) => words(text).includes(item)) || 'amazon';
  const snapshot = await MarketflowSnapshot.findOne({ platform, endpoint: 'overview' }).lean();
  const title = PLATFORM_TITLE[platform];
  if (!snapshot) return `${title} has no saved overview snapshot yet.`;
  const updated = new Date(snapshot.syncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const summary = extractOrdersSummary(platform, snapshot.data);
  return summary
    ? `${title} ${summary}. Updated ${updated}.`
    : `${title} snapshot exists but the order figure wasn't found in it. Updated ${updated}.`;
}

// "Pending" here means not-yet-completed work (Pending / In Progress / Approval
// Pending), which is how admins actually use the word casually — not the
// narrower literal Task.status === 'Pending'.
async function pendingTasksAnswer(orgId, text) {
  const tasks = await Task.find({ organizationId: orgId, status: { $ne: 'Completed' } })
    .select('title department priority assignedTo')
    .populate('assignedTo', 'firstName lastName')
    .lean();
  if (!tasks.length) return 'No pending tasks right now — every department is clear.';

  const byDept = new Map();
  for (const task of tasks) {
    const dept = task.department || 'Unassigned';
    if (!byDept.has(dept)) byDept.set(dept, []);
    byDept.get(dept).push(task);
  }
  const mentionedDept = [...byDept.keys()].find((dept) => words(text).includes(dept.toLowerCase()));
  const scoped = mentionedDept ? new Map([[mentionedDept, byDept.get(mentionedDept)]]) : byDept;
  const depts = [...scoped.entries()].sort((a, b) => b[1].length - a[1].length);

  const lines = [`Pending tasks: ${tasks.length} total across ${byDept.size} department${byDept.size === 1 ? '' : 's'}.`];
  for (const [dept, list] of depts) {
    lines.push(`\n*${dept}* (${list.length})`);
    for (const task of list.slice(0, 8)) {
      lines.push(`• ${task.title} — ${nameOf(task.assignedTo) || 'Unassigned'}`);
    }
    if (list.length > 8) lines.push(`…and ${list.length - 8} more`);
  }
  return lines.join('\n').slice(0, 4000);
}

// Document Wallet files live either on local disk (dev / no Drive configured)
// or Google Drive — mirrors the fallback order in documentWallet.controller's
// streamFile, just returning a buffer instead of piping to an HTTP response.
async function getDocumentFileBuffer(driveId) {
  if (localFileStorage.exists(driveId)) return localFileStorage.readBuffer(driveId);
  try {
    const { buffer } = await googleDrive.getFileBuffer(driveId);
    return buffer;
  } catch (err) {
    logger.warn(`[WA Operations] Could not fetch Drive file ${driveId}: ${err.message}`);
    return null;
  }
}

const DOCUMENT_STOPWORDS = new Set(['send', 'share', 'get', 'fetch', 'download', 'the', 'me', 'please', 'document', 'documents', 'file', 'files', 'copy', 'of', 'a', 'an', 'latest', 'current']);
// Sends the matched document straight back as a WhatsApp media message and
// returns null (handler already replied); any other outcome (no match,
// ambiguous match, missing file, upload failure) returns a text explanation
// for the caller to send normally.
async function documentAnswer(orgId, phone, text) {
  const keywords = significantTokens(text).filter((token) => !DOCUMENT_STOPWORDS.has(token));
  if (!keywords.length) return 'Tell me which document to send — e.g. "send GST certificate" or "send October invoice".';
  const pattern = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(pattern, 'i');
  const docs = await Document.find({ organizationId: orgId, $or: [{ name: regex }, { category: regex }, { docNo: regex }] })
    .select('name category docNo versions').lean();
  if (!docs.length) return `No document matching "${keywords.join(' ')}" was found in the Document Wallet.`;
  if (docs.length > 1) return `Found ${docs.length} matching documents — reply with a more specific name:\n${docs.slice(0, 8).map((d) => `• ${d.name} (${d.category})`).join('\n')}`;

  const doc = docs[0];
  const latestVersion = doc.versions?.[doc.versions.length - 1];
  const file = latestVersion?.files?.[latestVersion.files.length - 1];
  if (!file) return `"${doc.name}" has no uploaded file yet.`;

  const buffer = await getDocumentFileBuffer(file.driveId);
  if (!buffer) return `Found "${doc.name}" but could not retrieve the stored file. It may need to be re-uploaded.`;
  const mediaId = await whatsappCloud.uploadMedia(buffer, file.name, file.type || 'application/octet-stream');
  if (!mediaId) return `Found "${doc.name}" but the file could not be uploaded to WhatsApp right now.`;
  const sent = await whatsappCloud.sendDocument(phone, { mediaId, filename: file.name, caption: `${doc.name} (${doc.category})` });
  if (!sent) return `Found "${doc.name}" but WhatsApp delivery failed.`;
  logger.info(`[WA Operations] Sent document "${doc.name}" to ${phone}`);
  return null;
}

async function prepareTask({ orgId, operator, phone, message, sourceMessageId }) {
  const users = await User.find({ organizationId: orgId, isActive: true }).select('firstName lastName department').lean();
  const named = resolveMentions(users.map((user) => ({ ref: user, nameTokens: significantTokens(user.firstName) })), message);
  const primary = named[0];
  const title = message.replace(/^.*?\b(assign|create|add)\b\s*/i, '').replace(/\bto\s+.+?(?:\bby\b|$)/i, '').trim() || 'New WhatsApp workflow task';
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const payload = { title: title.slice(0, 200), description: message, department: primary?.department || 'Operations', assignedTo: primary?._id || null, watchers: named.slice(1).map((user) => user._id), assigneeNames: named.map(nameOf), priority: /urgent|critical/i.test(message) ? 'urgent' : /high/i.test(message) ? 'high' : 'medium', dueDate: null };
  await WhatsAppOperation.create({ organizationId: orgId, requestedBy: operator._id, senderPhone: phone, sourceMessageId, confirmationCode: code, action: 'create_task', payload, expiresAt: new Date(Date.now() + 15 * 60 * 1000) });
  logger.info(`[WA Operations] ${operator.email || operator._id} drafted task "${payload.title}" (code ${code}, owner: ${payload.assigneeNames[0] || 'none'})`);
  const people = payload.assigneeNames.length ? ` Owner: ${payload.assigneeNames[0]}${payload.assigneeNames.length > 1 ? `; watchers: ${payload.assigneeNames.slice(1).join(', ')}.` : '.'}` : ' No owner was recognised.';
  return `Task draft ready: "${payload.title}".${people}\nReply CONFIRM ${code} to create it, or CANCEL ${code} to discard. Expires in 15 minutes.`;
}

async function confirmOperation({ orgId, operator, phone, message }) {
  const match = words(message).match(/^(confirm|cancel)\s+([a-f0-9]{6})\b/i);
  if (!match) return null;
  const operation = await WhatsAppOperation.findOne({ organizationId: orgId, senderPhone: phone, confirmationCode: match[2].toUpperCase(), status: 'pending', expiresAt: { $gt: new Date() } });
  if (!operation) {
    logger.warn(`[WA Operations] ${operator.email || operator._id} sent ${match[1].toUpperCase()} with an invalid/expired code`);
    return 'That confirmation code is invalid or expired.';
  }
  if (match[1].toLowerCase() === 'cancel') {
    operation.status = 'cancelled'; await operation.save();
    logger.info(`[WA Operations] ${operator.email || operator._id} cancelled operation ${operation.confirmationCode}`);
    return 'Cancelled. No workflow task was created.';
  }
  const task = await Task.create({ ...operation.payload, organizationId: orgId, assignedBy: operator._id, createdBy: operator._id, status: operation.payload.assignedTo ? 'Assigned' : 'Pending', tags: ['whatsapp-operations-agent'] });
  operation.status = 'confirmed'; operation.completedAt = new Date(); operation.resultId = task._id; await operation.save();
  logger.info(`[WA Operations] ${operator.email || operator._id} confirmed operation ${operation.confirmationCode} → created task ${task._id} "${task.title}"`);
  return `Done. Task "${task.title}" was created${operation.payload.assigneeNames?.[0] ? ` and assigned to ${operation.payload.assigneeNames[0]}` : ''}.`;
}

async function handleAdminOperationsMessage({ org, message, senderPhone, senderName }) {
  const admins = enabledAdminNumbers();
  if (!admins.includes(senderPhone)) {
    logger.info(`[WA Operations] DIAG: senderPhone="${senderPhone}" admins=${JSON.stringify(admins)} rawEnv="${process.env.WHATSAPP_OPERATIONS_ADMIN_NUMBERS}" — not in admin allowlist, processed as lead/notification`);
    return false;
  }
  const operator = await User.findOne({ organizationId: org._id, isActive: true, $or: [{ phone: new RegExp(`${senderPhone}$`) }, { whatsapp: new RegExp(`${senderPhone}$`) }] });
  if (!operator || !['founder', 'chairman', 'super_admin', 'admin'].includes(operator.role)) {
    logger.warn(`[WA Operations] Inbound message from allowlisted number ${senderPhone} has no matching admin-role user — ignoring`);
    return false;
  }
  const text = message.text?.body?.trim();
  logger.info(`[WA Operations] Admin command from ${nameOf(operator)} (${senderPhone}): "${text || `[${message.type}]`}"`);
  if (!text) { await reply(senderPhone, 'Please send a text command. I can check attendance, marketplace orders, or prepare a task.'); return true; }
  const confirmed = await confirmOperation({ orgId: org._id, operator, phone: senderPhone, message: text });
  if (confirmed) { await reply(senderPhone, confirmed); return true; }
  if (/\b(assign|create|add)\b/.test(words(text)) && /\b(task|report|follow.?up|meeting|remind)/.test(words(text))) { await reply(senderPhone, await prepareTask({ orgId: org._id, operator, phone: senderPhone, message: text, sourceMessageId: message.id })); return true; }
  if ((/\bpending\b/.test(words(text)) && /\btask/.test(words(text))) || /\bworkflow\b/.test(words(text))) { await reply(senderPhone, await pendingTasksAnswer(org._id, text)); return true; }
  // Marketplace is checked before attendance — "latest" contains "late" as a
  // literal substring, so with word-boundary matching alone a query like
  // "Flipkart latest saved data" would still also satisfy \bpresent\b-style
  // attendance patterns in edge phrasings; platform names are unambiguous,
  // so give them priority.
  if (/\b(amazon|flipkart|meesho|snapdeal|marketplace|orders)\b/.test(words(text))) { await reply(senderPhone, await marketplaceAnswer(text)); return true; }
  if (/\b(attendance|present|late|punch)\b/.test(words(text))) { await reply(senderPhone, await attendanceAnswer(org._id, text)); return true; }
  // Document requests are checked last among the "known intents" — their
  // trigger includes generic words like "send"/"share" that would otherwise
  // shadow the more specific intents above (e.g. "send me Amazon orders").
  // A document-specific word (certificate/invoice/...) still catches early
  // even if phrased oddly, since those words are unambiguous.
  if (/\b(document|certificate|invoice|license|licence|agreement|contract|send|share|download)\b/.test(words(text))) {
    const result = await documentAnswer(org._id, senderPhone, text);
    if (result) await reply(senderPhone, result);
    return true;
  }
  await reply(senderPhone, `Hi ${senderName || nameOf(operator)}. I can check today's attendance/late list, marketplace orders, pending tasks per department, send a document from the Document Wallet, and prepare workflow tasks. Actions require CONFIRM <code>.`);
  return true;
}

async function getAgentStatus() {
  const recentOperations = await WhatsAppOperation.find({}).sort({ createdAt: -1 }).limit(10)
    .select('senderPhone action status confirmationCode createdAt completedAt').lean();
  return {
    cloudApiConfigured: whatsappCloud.isConfigured(),
    signatureVerificationEnforced: !!process.env.WHATSAPP_CLOUD_APP_SECRET,
    webhookVerifyTokenConfigured: !!process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    adminNumbersConfigured: enabledAdminNumbers().length,
    recentOperations,
  };
}

module.exports = {
  handleAdminOperationsMessage,
  enabledAdminNumbers,
  getAgentStatus,
  // Test exports for unit testing
  levenshtein,
  tokenizeWithPositions,
  significantTokens,
  toleranceFor,
  bestAvailableMatch,
  resolveMentions,
  extractOrdersSummary,
  attendanceAnswer,
  marketplaceAnswer,
  pendingTasksAnswer,
  documentAnswer,
  prepareTask,
  confirmOperation,
  reply,
};
