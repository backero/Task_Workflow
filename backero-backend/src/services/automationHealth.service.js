const Organization = require('../models/Organization');
const Task = require('../models/Task');
const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const drive = require('./googleDrive.service');
const { getStatus: getWhatsAppStatus, isConnected: isWhatsAppConnected } = require('./whatsapp.service');
const croSync = require('./whatsappCroSync.service');
const { TASK_STATUS } = require('../utils/constants');

const PLATFORMS = ['amazon', 'flipkart', 'meesho', 'snapdeal'];
const istDate = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const agoMinutes = (date) => date ? Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60000)) : null;
const state = (status, detail, extra = {}) => ({ status, detail, ...extra });

function syncState({ enabled, lastSyncedAt, error, label }) {
  if (!enabled) return state('not_configured', `${label} is not configured.`);
  if (error) return state('failed', error, { lastSyncedAt });
  const age = agoMinutes(lastSyncedAt);
  if (age === null) return state('waiting', `${label} is connected but has not completed a sync yet.`);
  if (age > 20) return state('delayed', `${label} last succeeded ${age} minutes ago.`, { lastSyncedAt });
  return state('healthy', `${label} last succeeded ${age === 0 ? 'just now' : `${age} minutes ago`}.`, { lastSyncedAt });
}

async function getAutomationHealth(organizationId) {
  const [organization, google, snapshots, overdueTasks, staleTasks] = await Promise.all([
    Organization.findById(organizationId).select('emailLeadSync googleSheets marketplaceSheets').lean(),
    drive.getConnectionStatus().catch(() => ({ connected: false, healthy: false })),
    MarketplaceSellerSnapshot.find({ organizationId }).sort({ capturedAt: -1 }).lean(),
    Task.countDocuments({ organizationId, isOverdue: true, status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED, TASK_STATUS.CANCELLED] } }),
    Task.countDocuments({
      organizationId,
      status: TASK_STATUS.IN_PROGRESS,
      isArchived: { $ne: true },
      $or: [
        { lastUpdateAt: { $lt: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
        { lastUpdateAt: null, startDate: { $lt: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
      ],
    }),
  ]);

  if (!organization) throw new Error('Organization not found');
  const byPlatform = new Map();
  for (const snapshot of snapshots) if (!byPlatform.has(snapshot.platform)) byPlatform.set(snapshot.platform, snapshot);
  const marketplace = PLATFORMS.map((platform) => {
    const snapshot = byPlatform.get(platform);
    if (!snapshot) return { platform, ...state('missing', 'No seller capture has been saved yet.') };
    const today = snapshot.date === istDate();
    const captureState = snapshot.data?.status?.state || snapshot.data?.status;
    if (!today || captureState === 'needs_you') return {
      platform,
      ...state(captureState === 'needs_you' ? 'needs_login' : 'delayed', captureState === 'needs_you' ? 'Seller login needs attention.' : `Latest verified capture is ${snapshot.date}.`, { capturedAt: snapshot.capturedAt, source: snapshot.source }),
    };
    return { platform, ...state('healthy', 'Verified capture available for today.', { capturedAt: snapshot.capturedAt, source: snapshot.source }) };
  });

  const whatsappConnected = isWhatsAppConnected();
  const cro = croSync.getDebugInfo();
  const items = {
    google: google.healthy
      ? state('healthy', `Google connected as ${google.connectedEmail || 'configured account'}.`)
      : state(google.connected ? 'needs_reconnect' : 'not_configured', google.connected ? 'Google permission needs reconnecting.' : 'Google account is not connected.'),
    gmail: syncState({ enabled: organization.emailLeadSync?.enabled, lastSyncedAt: organization.emailLeadSync?.lastSyncedAt, error: organization.emailLeadSync?.lastError, label: 'Gmail lead sync' }),
    sheets: syncState({ enabled: organization.marketplaceSheets?.enabled, lastSyncedAt: organization.marketplaceSheets?.lastSyncedAt, error: organization.marketplaceSheets?.lastSyncResult?.error, label: 'Marketplace Sheets export' }),
    whatsapp: whatsappConnected
      ? state('healthy', 'Notification WhatsApp is connected.')
      : state('needs_login', getWhatsAppStatus() === 'qr_ready' ? 'Scan the notification WhatsApp QR to resume delivery.' : 'Notification WhatsApp is disconnected.'),
    croWhatsApp: cro?.status === 'connected'
      ? state('healthy', 'CRO WhatsApp backup is connected.')
      : state('needs_login', cro?.status === 'qr_ready' ? 'Scan the CRO WhatsApp QR to resume chat backup.' : 'CRO WhatsApp backup is disconnected.'),
    tasks: (overdueTasks || staleTasks)
      ? state('attention', `${overdueTasks} overdue task(s), ${staleTasks} in-progress task(s) without a two-hour update.`, { overdueTasks, staleTasks })
      : state('healthy', 'No overdue or stale in-progress tasks.', { overdueTasks: 0, staleTasks: 0 }),
  };

  const values = [...Object.values(items), ...marketplace];
  const needsAttention = values.filter((item) => !['healthy', 'not_configured'].includes(item.status)).length;
  return { checkedAt: new Date(), overall: needsAttention ? 'attention' : 'healthy', needsAttention, items, marketplace };
}

module.exports = { getAutomationHealth };
