const cron = require('node-cron');
const Task = require('../models/Task');
const Lead = require('../models/Lead');
const Product = require('../models/Product');
const Transaction = require('../models/Transaction');
const User = require('../models/User');
const Organization = require('../models/Organization');
const MarketplaceDaily = require('../models/MarketplaceDaily');
const MarketplacePlan = require('../models/MarketplacePlan');
const MarketplacePlanProgress = require('../models/MarketplacePlanProgress');
const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const Invoice = require('../models/Invoice');
const TeamReward = require('../models/TeamReward');
const Remainder = require('../models/Remainder');
const { createNotification, bulkCreateNotifications } = require('./notification.service');
const { runDocumentExpiryReminders } = require('./documentWallet.service');
const {
  sendTaskOverdueEmployee, sendTaskOverdueManager, sendInProgressLeadUpdate, sendActiveClientStageUpdate,
  sendOverdueFollowUpRepAlert, sendStaleLeadManagerAlert, sendTasksDueTodaySummary, sendTeamTaskOverdueAlert,
  sendDailyReportSummary, sendDailyReportMarketplace, sendDailyReportPDF, sendGenericAlert, sendReorderOfferReminder,
} = require('./whatsappCloud.service');

// Individual DMs replace the old WhatsApp-group broadcast (Cloud API can't send to groups at all).
// Excludes user IDs already notified directly (e.g. the assignee/manager) to avoid duplicate pings.
async function notifyDepartmentMembers(organizationId, departmentName, excludeUserIds, sendFn, args) {
  const excluded = new Set((excludeUserIds || []).filter(Boolean).map(String));
  const members = await User.find({
    organizationId, department: departmentName, isActive: true,
    _id: { $nin: [...excluded] },
  }).select('phone whatsapp settings');
  await Promise.all(members.map((m) => {
    const waPhone = m.whatsapp || m.phone;
    if (!waPhone || m.settings?.notifications?.whatsapp === false) return null;
    return sendFn(waPhone, args).catch(() => {});
  }));
}
const { generateDailyReportPDF } = require('./reportPdf.service');
const { autoSyncAllOrgs } = require('./googleSheets.service');
const { syncAllEmailLeadInboxes } = require('./emailLeadSync.service');
const { runClientNurture } = require('./clientNurture.service');
const { TASK_STATUS, LEAD_STATUS, ROLES, ROLE_HIERARCHY, SOCKET_EVENTS, DEPARTMENTS } = require('../utils/constants');
const logger = require('../utils/logger');

let io;

const MARKETPLACE_ORDER = ['amazon', 'flipkart', 'meesho', 'snapdeal'];
const istDate = (date = new Date()) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const asNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const snapshotMetric = (snapshot, keys) => {
  const metrics = snapshot?.metrics || {};
  for (const key of keys) {
    // Snapshots can be created by the scheduled archive or by the API route.
    // The route stores dotted source keys as `__` because Mongo Map fields do
    // not allow dots, while the scheduled archive preserves the original
    // dotted keys in a Mixed field. Read both formats so a real metric never
    // becomes "unavailable" simply because it was archived through a
    // different, otherwise valid, path.
    for (const storedKey of [key, key.replace(/\./g, '__')]) {
      const value = asNumber(metrics[storedKey]);
      if (value !== null) return value;
    }
  }
  return null;
};
const snapshotDataMetric = (snapshot, paths = []) => {
  for (const path of paths) {
    const value = path.split('.').reduce((current, key) => current?.[key], snapshot?.data);
    const numeric = asNumber(value);
    if (numeric !== null) return numeric;
  }
  return null;
};
const marketplaceKpis = (snapshot) => {
  const keys = {
    amazon: { orders: [['business_reports.units_ordered', 'orders.units_ordered_today'], ['platforms.amazon_in.orders', 'amazon_in.orders', 'orders.orders_today']], sales: [['business_reports.ordered_product_sales', 'sales.ordered_product_sales_today', 'sales.today_global_sales'], ['platforms.amazon_in.revenue', 'amazon_in.revenue', 'sales.today_global_sales']], impressions: [['ads.impressions', 'advertising.impressions'], ['platforms.amazon_in.impressions', 'amazon_in.impressions']], clicks: [['ads.clicks', 'advertising.clicks'], ['platforms.amazon_in.clicks', 'amazon_in.clicks']], ctr: [['ads.ctr', 'ads.ctr_pct', 'advertising.ctr'], ['platforms.amazon_in.ctr_pct', 'amazon_in.ctr_pct']], cvr: [['ads.cvr', 'ads.cvr_pct', 'business_reports.unit_session_percentage'], ['platforms.amazon_in.cvr_pct', 'amazon_in.cvr_pct']] },
    flipkart: { orders: [['home.new_orders', 'home.units_today'], ['account_metrics.home.new_orders', 'account_metrics.home.units_today', 'account_metrics.business_health.units_7d']], sales: [['home.sales_today'], ['account_metrics.home.sales_today', 'account_metrics.business_health.sales_7d']], impressions: [['ads.views', 'ads.impressions'], ['account_metrics.home.impressions_latest', 'account_metrics.business_health.impressions_7d']], clicks: [['ads.clicks'], ['account_metrics.ads.clicks']], ctr: [['ads.ctr_pct', 'ads.ctr'], ['account_metrics.ads.ctr_pct']], cvr: [['ads.cvr_pct', 'ads.cvr'], ['account_metrics.ads.cvr_pct', 'account_metrics.business_health.conversion_7d_pct']] },
    meesho: { orders: [['home.daily_orders'], ['account_metrics.home.daily_orders', 'kpis.orders_7d']], sales: [[], ['account_metrics.home.daily_sales', 'kpis.sales_7d']], impressions: [['home.daily_views'], ['account_metrics.home.daily_views', 'kpis.impressions_7d']], clicks: [[], ['account_metrics.home.daily_clicks', 'kpis.clicks_7d']], ctr: [[], ['kpis.ctr']], cvr: [[], ['kpis.conversion_pct_7d']] },
    snapdeal: { orders: [['dashboard.orders_processed', 'dashboard.orders_booked'], ['week.orders', 'panel.orders_processed']], sales: [['dashboard.sales_completed'], ['week.revenue', 'panel.sales_completed']], impressions: [['ads.impressions'], ['week.impressions']], clicks: [['ads.clicks'], ['week.clicks']], ctr: [['ads.ctr'], ['week.ctr']], cvr: [['ads.cvr'], ['week.cvr']] },
  }[snapshot?.platform] || {};
  return Object.fromEntries(Object.entries(keys).map(([name, [metricKeys, dataPaths]]) => [name,
    snapshotMetric(snapshot, metricKeys) ?? snapshotDataMetric(snapshot, dataPaths),
  ]));
};
const formatMarketplaceLine = (snapshot) => {
  const name = String(snapshot.platform || '').toUpperCase();
  const kpis = marketplaceKpis(snapshot);
  const fields = [
    `Orders: ${kpis.orders === null ? 'unavailable' : kpis.orders.toLocaleString('en-IN')}`,
    `Sales: ${kpis.sales === null ? 'unavailable' : `₹${Math.round(kpis.sales).toLocaleString('en-IN')}`}`,
    `Impressions: ${kpis.impressions === null ? 'unavailable' : kpis.impressions.toLocaleString('en-IN')}`,
    `Clicks: ${kpis.clicks === null ? 'unavailable' : kpis.clicks.toLocaleString('en-IN')}`,
    `CTR: ${kpis.ctr === null ? 'unavailable' : `${kpis.ctr.toFixed(2)}%`}`,
    `CVR: ${kpis.cvr === null ? 'unavailable' : `${kpis.cvr.toFixed(2)}%`}`,
  ];
  const state = snapshot.data?.status?.state;
  return [
    `• ${name}${state && state !== 'ok' ? ` (${state} capture)` : ''}`,
    ...fields.map((field) => `  ${field}`),
  ].join('\n');
};

// Seller portals publish at different times. Use each platform's newest
// saved capture and make its date explicit instead of presenting good data as
// empty solely because today's capture has not completed yet.
const snapshotCaptureDate = (snapshot) => {
  const storedDate = String(snapshot?.date || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(storedDate)) return storedDate;
  const capturedAt = snapshot?.capturedAt || snapshot?.createdAt;
  return capturedAt ? istDate(new Date(capturedAt)) : 'unknown date';
};

const formatMarketplaceCapture = (snapshot) => {
  const captureDate = snapshotCaptureDate(snapshot);
  const label = captureDate === istDate()
    ? `Capture date: ${captureDate}`
    : `Latest verified capture: ${captureDate} (not yet captured today)`;
  return `${formatMarketplaceLine(snapshot)}\n  ${label}`;
};

const getLatestMarketplaceSnapshots = async (organizationId) => {
  const rows = await MarketplaceSellerSnapshot.find({ organizationId })
    .sort({ date: -1, capturedAt: -1, createdAt: -1 })
    .lean();
  const byPlatform = new Map();
  for (const row of rows) {
    if (row?.platform && !byPlatform.has(row.platform)) byPlatform.set(row.platform, row);
  }
  return MARKETPLACE_ORDER.map((platform) => byPlatform.get(platform)).filter(Boolean);
};

// Meta template variables cannot safely contain line breaks. Instead of
// flattening an entire business briefing into one unreadable paragraph, send
// one short card per decision area (and one per marketplace). This keeps the
// notification readable without requiring a manual message from the user.
const phoneKey = (phone) => String(phone || '').replace(/\D/g, '');

const sendBriefingCards = async (phone, heading, sections) => {
  for (const section of sections) {
    const delivered = await sendGenericAlert(phone, {
      title: `${heading} — ${section.heading}`,
      message: section.message,
      actionUrl: '/dashboard/founder',
    });
    if (!delivered) logger.warn(`[Briefing] WhatsApp delivery failed for ${section.heading}`);
  }
};

const getTodayMarketplaceBrief = async (organizationId) => {
  const rows = await getLatestMarketplaceSnapshots(organizationId);
  const byPlatform = new Map(rows.map((row) => [row.platform, row]));
  return {
    lines: MARKETPLACE_ORDER.map((platform) => byPlatform.get(platform)
      ? formatMarketplaceCapture(byPlatform.get(platform))
      : `• ${platform.toUpperCase()}: no verified capture has been saved yet`),
  };
};

const startAutomationEngine = (socketIo) => {
  io = socketIo;
  logger.info('Starting Backero automation engine...');

  // Every five minutes: catch an overdue task almost immediately.
  cron.schedule('*/5 * * * *', () => {
    runOverdueTaskCheck().catch(logger.error);
  });

  // Every ten minutes, find work that has missed its two-hour update checkpoint.
  cron.schedule('*/10 * * * *', () => {
    runTaskUpdateSlaCheck().catch(logger.error);
  });

  // Every hour: check stale leads (no follow-up in 2 days)
  cron.schedule('0 * * * *', () => {
    runStaleLedCheck().catch(logger.error);
  });

  // Every day at 9 PM IST: send daily report to all admins
  cron.schedule('30 15 * * *', () => {  // 9 PM IST = 15:30 UTC
    runDailyReport().catch(logger.error);
  });

  // Every day at 8 AM IST: send follow-up reminders
  cron.schedule('30 2 * * *', () => {  // 8 AM IST = 2:30 AM UTC
    runFollowUpReminders().catch(logger.error);
    runOverdueFollowUpCheck().catch(logger.error);
  });

  // Every day at 9:15 AM IST: a single actionable digest for leadership. This
  // deliberately targets Admins and the Production Manager so a client cannot
  // remain unattended just because the assigned sales rep missed the alert.
  cron.schedule('45 3 * * *', () => {  // 9:15 AM IST = 3:45 AM UTC
    runLongUnfollowedClientDigest().catch(logger.error);
  });

  // At 9:20 AM IST, leadership receives one concise action list. It is kept
  // separate from the detailed 9 PM report: this is for deciding what needs
  // attention at the start of the working day.
  cron.schedule('50 3 * * *', () => {  // 9:20 AM IST = 3:50 AM UTC
    runManagementActionBriefing().catch(logger.error);
  });

  // Every day at 2 PM IST: midday overdue follow-up check
  cron.schedule('30 8 * * *', () => {  // 2 PM IST = 8:30 AM UTC
    runOverdueFollowUpCheck().catch(logger.error);
  });

  // Every Monday at 9 AM IST: one consolidated low-stock digest to managers
  cron.schedule('30 3 * * 1', () => {  // 9 AM IST = 3:30 AM UTC
    runWeeklyStockDigest().catch(logger.error);
  });

  // 1st of every month at 9 AM IST: one consolidated low-stock digest to admins/founders
  cron.schedule('30 3 1 * *', () => {  // 9 AM IST = 3:30 AM UTC
    runMonthlyStockDigest().catch(logger.error);
  });

  // Every day at 10 AM IST: send daily stage updates to all active leads (Sample, In Progress, Ready to Dispatch, Payment Pending)
  cron.schedule('30 4 * * *', () => {  // 10 AM IST = 4:30 AM UTC
    runActiveClientUpdates().catch(logger.error);
  });

  // Every day at 11 AM IST: nudge clients who were dispatched ~7 days ago and haven't reordered
  cron.schedule('30 5 * * *', () => {  // 11 AM IST = 5:30 AM UTC
    runReorderReminderCheck().catch(logger.error);
  });

  // Every day at 9 AM IST: send due-today task reminders to department groups
  cron.schedule('30 3 * * *', () => {  // 9 AM IST = 3:30 AM UTC
    runDueTodayTaskReminder().catch(logger.error);
  });

  // Every day at 9:05 AM IST: send the owner's due/overdue reminders. This
  // runs after the regular task digest so the two messages do not collide.
  cron.schedule('35 3 * * *', () => {
    runRemainderCheck().catch(logger.error);
  });

  // Every 5 minutes: sync Google Sheets leads for all connected orgs
  cron.schedule('*/5 * * * *', () => {
    autoSyncAllOrgs().catch(logger.error);
  });

  // Gmail has no password-based access here: each connected company inbox is
  // polled with its revocable read-only OAuth token. Five minutes keeps CRM
  // follow-up timely without consuming Gmail API quota aggressively.
  cron.schedule('*/5 * * * *', () => {
    syncAllEmailLeadInboxes(io).catch(logger.error);
  });

  // Review opted-in client conversations twice daily. The nurture service
  // enforces one message/day unless a genuine milestone is raised elsewhere.
  cron.schedule('30 4,10 * * *', () => {
    runClientNurture().catch(logger.error);
  });

  // Every day at 8 AM IST: check overdue/due-soon invoices, alert Accounts & Finance
  cron.schedule('30 2 * * *', () => {  // 8 AM IST = 2:30 AM UTC
    runOverdueInvoiceCheck().catch(logger.error);
  });

  // Every day at 8:05 AM IST: Document Wallet expiry/renewal reminders (email + in-app + WhatsApp)
  // 8:05 AM IST = 2:35 AM UTC — offset 5 min from other 2:30-slot jobs to avoid a pile-up
  cron.schedule('35 2 * * *', () => {
    runDocumentExpiryReminders(io).catch(logger.error);
  });

  // Fires every Monday at 9:15 AM IST, but only actually flags a new team reward once
  // every 2 weeks — see REWARD_PERIOD_EPOCH below for how the biweekly boundary works.
  cron.schedule('45 3 * * 1', () => {  // 9:15 AM IST = 3:45 AM UTC
    runWeeklyTeamRewardCheck().catch(logger.error);
  });

  logger.info('Automation engine started successfully');
};

const runOverdueTaskCheck = async () => {
  logger.info('Running overdue task check...');
  const now = new Date();

  // ── Newly overdue tasks ────────────────────────────────────────────────────
  const overdueTasks = await Task.find({
    dueDate: { $lt: now },
    status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED, TASK_STATUS.CANCELLED] },
    isOverdue: false,
  })
    .populate('assignedTo', 'firstName lastName phone whatsapp role department')
    .populate('assignedBy', 'firstName lastName phone whatsapp');

  for (const task of overdueTasks) {
    // Atomic, guarded write — if the task was completed/achieved/cancelled by a user
    // while this batch was being processed, the guard fails and we skip it entirely
    // instead of overwriting fresh data with this loop's stale in-memory snapshot.
    const guard = await Task.updateOne(
      { _id: task._id, status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED, TASK_STATUS.CANCELLED] } },
      { $set: { isOverdue: true, overdueNotificationsSent: 1, lastReminderSent: new Date(), 'overdueRecovery.requestedAt': new Date() } },
    );
    if (guard.matchedCount === 0) continue;

    const employeeName = task.assignedTo ? `${task.assignedTo.firstName} ${task.assignedTo.lastName}` : 'Unknown';
    const assignedByName = task.assignedBy ? `${task.assignedBy.firstName} ${task.assignedBy.lastName}` : '—';

    // 1. In-app + WhatsApp to employee
    if (task.assignedTo) {
      await createNotification({
        organizationId: task.organizationId,
        recipient: task.assignedTo._id,
        title: '⚠️ Task Overdue',
        message: `Your task "${task.title}" is overdue. Please update immediately.`,
        type: 'task', priority: 'high',
        actionUrl: `/tasks/${task._id}`,
        reference: { model: 'Task', id: task._id },
        // The detailed overdue WhatsApp is sent directly below. Keep the
        // in-app notification here, but avoid delivering a second generic
        // WhatsApp for the same overdue event.
        channels: { inApp: true, whatsapp: false },
      }, io);

      // Direct WhatsApp to employee
      const empPhone = task.assignedTo.whatsapp || task.assignedTo.phone;
      if (empPhone) {
        await sendTaskOverdueEmployee(empPhone, {
          title: task.title, assignedByName,
          dueDate: task.dueDate, overdueCount: 1, taskId: task._id,
        });
      }
    }

    // 2. In-app to manager (assignedBy)
    if (task.assignedBy && task.assignedBy._id?.toString() !== task.assignedTo?._id?.toString()) {
      await createNotification({
        organizationId: task.organizationId,
        recipient: task.assignedBy._id,
        title: '⚠️ Team Task Overdue',
        message: `"${task.title}" assigned to ${employeeName} is now overdue.`,
        type: 'escalation', priority: 'high',
        actionUrl: `/tasks/${task._id}`,
        reference: { model: 'Task', id: task._id },
        // sendTaskOverdueManager below is the single WhatsApp delivery.
        channels: { inApp: true, whatsapp: false },
      }, io);

      // Direct WhatsApp to manager
      const mgrPhone = task.assignedBy.whatsapp || task.assignedBy.phone;
      if (mgrPhone) {
        await sendTaskOverdueManager(mgrPhone, {
          title: task.title, employeeName,
          department: task.department, dueDate: task.dueDate, priority: task.priority,
          taskId: task._id,
        });
      }
    }

    // 3. WhatsApp DM to the rest of the department team (individual sends — Cloud API can't message groups)
    await notifyDepartmentMembers(
      task.organizationId, task.department,
      [task.assignedTo?._id, task.assignedBy?._id],
      sendTeamTaskOverdueAlert,
      { department: task.department, title: task.title, employeeName, priority: task.priority, dueDate: task.dueDate },
    );

    // 4. WhatsApp to ALL admins/founders for every overdue task (skip assignedBy — they already got the manager message)
    await escalateToFounders(task, employeeName, task.assignedBy?._id);

    io?.to(`org:${task.organizationId}`).emit(SOCKET_EVENTS.OVERDUE_ALERT, { taskId: task._id, title: task.title });
  }

  // No repeat reminders — a task gets exactly one overdue notification (to employee,
  // manager, department team, and admins/founders, all above) when it first crosses
  // its due date. It won't be nagged about again unless reopened with a new due date
  // that later passes again.

  logger.info(`Overdue check: ${overdueTasks.length} new`);
};

// A short task cannot wait for an end-of-day reminder. This job sends an
// auditable checkpoint alert only once per two-hour interval, and informs the
// responsible manager at the same time so they can intervene early.
const runTaskUpdateSlaCheck = async () => {
  const now = new Date();
  const checkpoint = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const tasks = await Task.find({ status: TASK_STATUS.IN_PROGRESS, isArchived: { $ne: true }, startDate: { $exists: true } })
    .populate('assignedTo', 'firstName lastName phone whatsapp')
    .populate('assignedBy', 'firstName lastName phone whatsapp');
  let escalated = 0;
  for (const task of tasks) {
    const lastWork = task.lastUpdateAt || task.startDate;
    if (!lastWork || new Date(lastWork) > checkpoint) continue;
    if (task.lastUpdateReminderAt && new Date(task.lastUpdateReminderAt) > checkpoint) continue;
    task.lastUpdateReminderAt = now;
    task.missedUpdateCheckpoints = (task.missedUpdateCheckpoints || 0) + 1;
    task.activity.push({ action: 'Two-hour update checkpoint missed', details: { lastWork } });
    await task.save();
    const owner = task.assignedTo;
    const manager = task.assignedBy;
    if (owner) await createNotification({ organizationId: task.organizationId, recipient: owner._id, title: 'Work update required now', message: `Two hours passed without an update on "${task.title}". Post progress, evidence, or a blocker now.`, type: 'task', priority: 'high', actionUrl: '/tasks/my', reference: { model: 'Task', id: task._id }, channels: { inApp: true, whatsapp: true } }, io);
    if (manager && String(manager._id) !== String(owner?._id)) await createNotification({ organizationId: task.organizationId, recipient: manager._id, title: 'Team task has no two-hour update', message: `${owner ? `${owner.firstName} ${owner.lastName}` : 'Assignee'} has not updated "${task.title}" for two hours. Follow up now.`, type: 'escalation', priority: 'high', actionUrl: `/workflow/${task._id}`, reference: { model: 'Task', id: task._id }, channels: { inApp: true, whatsapp: true } }, io);
    escalated += 1;
  }
  if (escalated) logger.info(`[Task SLA] Escalated ${escalated} missed two-hour update checkpoint(s)`);
};

const escalateToFounders = async (task, employeeName = 'Team member', excludeId = null) => {
  const filter = {
    organizationId: task.organizationId,
    role: { $in: [ROLES.FOUNDER, ROLES.CHAIRMAN, ROLES.SUPER_ADMIN, ROLES.ADMIN] },
    isActive: true,
  };
  if (excludeId) filter._id = { $ne: excludeId };

  const admins = await User.find(filter).select('firstName lastName phone whatsapp');

  for (const admin of admins) {
    await createNotification({
      organizationId: task.organizationId,
      recipient: admin._id,
      title: '⚠️ Task Overdue Alert',
      message: `Task "${task.title}" (${task.department}) assigned to ${employeeName} is overdue.`,
      type: 'escalation', priority: 'high',
      actionUrl: `/tasks/${task._id}`,
      reference: { model: 'Task', id: task._id },
      // A detailed manager alert is sent directly below. Do not duplicate it
      // with the notification service's generic WhatsApp message.
      channels: { inApp: true, whatsapp: false },
    }, io);

    // Direct WhatsApp to admin
    const adminPhone = admin.whatsapp || admin.phone;
    if (adminPhone) {
      await sendTaskOverdueManager(adminPhone, {
        title: task.title, employeeName,
        department: task.department, dueDate: task.dueDate, priority: task.priority,
        taskId: task._id,
      });
    }
  }
};

// Leadership receives one digest rather than one WhatsApp per client. A client
// is considered long-unfollowed after five days without a completed contact;
// dispatched and lost clients are intentionally excluded.
const runLongUnfollowedClientDigest = async () => {
  const cutoff = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const activeFilter = {
    status: { $nin: ['Lost', 'Dispatched'] },
    $or: [
      { lastContactedAt: { $lt: cutoff } },
      { lastContactedAt: null, createdAt: { $lt: cutoff } },
    ],
  };
  const organizationIds = await Lead.distinct('organizationId', activeFilter);
  let digestsSent = 0;

  for (const organizationId of organizationIds) {
    const clients = await Lead.find({ ...activeFilter, organizationId })
      .select('name status lastContactedAt createdAt assignedTo')
      .populate('assignedTo', 'firstName lastName')
      .sort({ lastContactedAt: 1, createdAt: 1 })
      .limit(25)
      .lean();
    if (!clients.length) continue;

    const recipients = await User.find({
      organizationId,
      isActive: true,
      $or: [
        { role: { $in: [ROLES.ADMIN, ROLES.FOUNDER, ROLES.CHAIRMAN, ROLES.SUPER_ADMIN] } },
        { role: ROLES.MANAGER, department: DEPARTMENTS.PRODUCTION },
      ],
    }).select('_id');
    if (!recipients.length) continue;

    const clientLines = clients.slice(0, 6).map((client, index) => {
      const lastContact = client.lastContactedAt || client.createdAt;
      const days = Math.max(1, Math.floor((Date.now() - new Date(lastContact).getTime()) / 86400000));
      const owner = client.assignedTo ? `${client.assignedTo.firstName || ''} ${client.assignedTo.lastName || ''}`.trim() : 'Unassigned';
      return `${index + 1}. ${client.name} — ${client.status || 'New Lead'} — ${days}d — ${owner}`;
    });
    const more = clients.length > 6 ? `\n+${clients.length - 6} more client(s)` : '';
    const message = [
      `Active clients needing follow-up (5+ days): ${clients.length}`,
      '',
      ...clientLines,
      more,
      '',
      'Open Sample Development and contact the client today.',
    ].filter((line, index, all) => line || (index > 0 && index < all.length - 1)).join('\n');

    await Promise.all(recipients.map((recipient) => createNotification({
      organizationId,
      recipient: recipient._id,
      title: 'Client follow-up digest — action required',
      message,
      type: 'crm',
      priority: 'high',
      actionUrl: '/samples',
      channels: { inApp: true, whatsapp: true },
      metadata: { clientCount: clients.length, staleDays: 5 },
    }, io)));
    digestsSent += recipients.length;
  }

  logger.info(`[ClientFollowUpDigest] Sent ${digestsSent} admin/production-manager notification(s)`);
};

const runStaleLedCheck = async () => {
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

  const staleLeads = await Lead.find({
    status: { $nin: ['Payment Pending', 'Lost'] },
    assignedTo: { $ne: null },
    $or: [
      { lastContactedAt: { $lt: twoDaysAgo } },
      { lastContactedAt: null, createdAt: { $lt: twoDaysAgo } },
    ],
    isStale: false,
  }).populate('assignedTo', 'firstName lastName phone whatsapp')
    .populate('assignedBy', 'firstName lastName phone whatsapp');

  for (const lead of staleLeads) {
    lead.isStale = true;
    lead.followUpReminders = (lead.followUpReminders || 0) + 1;
    lead.lastReminderSent = new Date();
    await lead.save();

    const repName = lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName}` : 'Team member';
    const daysStale = Math.floor((Date.now() - (lead.lastContactedAt || lead.createdAt)) / 86400000);

    // In-app + WhatsApp reminder to rep
    await createNotification({
      organizationId: lead.organizationId,
      recipient: lead.assignedTo._id,
      title: '⚠️ Lead Needs Follow-up',
      message: `Lead "${lead.name}" (${lead.phone}) hasn't been contacted in ${daysStale} day${daysStale !== 1 ? 's' : ''}.`,
      type: 'crm',
      priority: 'medium',
      actionUrl: `/crm/leads/${lead._id}`,
      reference: { model: 'Lead', id: lead._id },
      channels: { inApp: true, whatsapp: true },
    }, io);

    // From 2nd reminder: WhatsApp to manager
    if (lead.followUpReminders >= 2) {
      const managerSources = [];
      if (lead.assignedBy) managerSources.push(lead.assignedBy);
      else {
        const orgManagers = await User.find({
          organizationId: lead.organizationId,
          role: { $in: [ROLES.MANAGER, ROLES.ADMIN, ROLES.FOUNDER] },
          isActive: true,
        }).select('firstName lastName phone whatsapp _id').limit(3);
        managerSources.push(...orgManagers);
      }

      for (const mgr of managerSources) {
        await createNotification({
          organizationId: lead.organizationId,
          recipient: mgr._id,
          title: '🚨 Stale Lead — Action Required',
          message: `Lead "${lead.name}" assigned to ${repName} has not been followed up. Reminder #${lead.followUpReminders}.`,
          type: 'escalation',
          priority: lead.followUpReminders >= 3 ? 'critical' : 'high',
          actionUrl: `/crm/leads/${lead._id}`,
          reference: { model: 'Lead', id: lead._id },
          channels: { inApp: true, whatsapp: true },
        }, io);

        const mgrPhone = mgr.whatsapp || mgr.phone;
        if (mgrPhone) {
          await sendStaleLeadManagerAlert(mgrPhone, {
            leadName: lead.name, repName, daysStale, reminderCount: lead.followUpReminders,
          }).catch(() => {});
        }
      }
    }
  }

  logger.info(`Stale lead check: ${staleLeads.length} stale leads processed`);
};

const runOverdueFollowUpCheck = async () => {
  logger.info('[OverdueFollowUp] Checking overdue scheduled follow-ups...');
  const now = new Date();
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

  const candidates = await Lead.find({
    status: { $nin: ['Payment Pending', 'Lost'] },
    assignedTo: { $ne: null },
    nextFollowUpAt: { $lt: now },
    $or: [{ lastReminderSent: null }, { lastReminderSent: { $lt: oneDayAgo } }],
  }).populate('assignedTo', 'firstName lastName phone whatsapp')
    .populate('assignedBy', 'firstName lastName phone whatsapp');

  // Filter: overdue only if not contacted after the scheduled follow-up date
  const overdueLeads = candidates.filter(lead =>
    !lead.lastContactedAt || lead.lastContactedAt < lead.nextFollowUpAt
  );

  let alerted = 0;
  for (const lead of overdueLeads) {
    const daysOverdue = Math.floor((now - lead.nextFollowUpAt) / 86400000) || 1;
    const repName = lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName}` : 'Team member';

    lead.followUpReminders = (lead.followUpReminders || 0) + 1;
    lead.lastReminderSent = new Date();
    await lead.save();

    // In-app + WhatsApp to rep
    await createNotification({
      organizationId: lead.organizationId,
      recipient: lead.assignedTo._id,
      title: '📞 Follow-up Overdue',
      message: `Scheduled follow-up with "${lead.name}" is ${daysOverdue} day${daysOverdue !== 1 ? 's' : ''} overdue.`,
      type: 'crm',
      priority: daysOverdue >= 2 ? 'high' : 'medium',
      actionUrl: `/crm/leads/${lead._id}`,
      reference: { model: 'Lead', id: lead._id },
      channels: { inApp: true, whatsapp: true },
    }, io);

    const repPhone = lead.assignedTo.whatsapp || lead.assignedTo.phone;
    if (repPhone) {
      await sendOverdueFollowUpRepAlert(repPhone, {
        leadName: lead.name, leadPhone: lead.phone, daysOverdue,
      }).catch(() => {});
    }

    // Escalate to manager if overdue > 1 day
    if (daysOverdue >= 2) {
      const mgr = lead.assignedBy;
      const mgrList = mgr ? [mgr] : await User.find({
        organizationId: lead.organizationId,
        role: { $in: [ROLES.MANAGER, ROLES.ADMIN, ROLES.FOUNDER] },
        isActive: true,
      }).select('firstName lastName phone whatsapp _id').limit(2);

      for (const m of (Array.isArray(mgrList) ? mgrList : [mgrList])) {
        await createNotification({
          organizationId: lead.organizationId,
          recipient: m._id,
          title: '⚠️ Follow-up Escalation',
          message: `"${lead.name}" follow-up assigned to ${repName} is ${daysOverdue} days overdue.`,
          type: 'escalation',
          priority: 'high',
          actionUrl: `/crm/leads/${lead._id}`,
          reference: { model: 'Lead', id: lead._id },
          channels: { inApp: true, whatsapp: true },
        }, io);

        const mgrPhone = m.whatsapp || m.phone;
        if (mgrPhone) {
          await sendStaleLeadManagerAlert(mgrPhone, {
            leadName: lead.name, repName, daysStale: daysOverdue, reminderCount: lead.followUpReminders,
          }).catch(() => {});
        }
      }
    }

    alerted++;
  }

  logger.info(`[OverdueFollowUp] ${alerted} overdue follow-ups alerted`);
};

// Nudges clients 7 days after dispatch if they haven't placed a new order yet
// (lead is still sitting in 'Dispatched', not progressed to Payment Pending/Won
// or Lost). Each lead gets exactly one reminder, tracked via reorderReminderSentAt.
const runReorderReminderCheck = async () => {
  logger.info('[ReorderReminder] Checking dispatches from ~7 days ago...');
  const now = new Date();
  const sevenDaysAgoStart = new Date(now - 8 * 24 * 60 * 60 * 1000);
  const sevenDaysAgoEnd = new Date(now - 7 * 24 * 60 * 60 * 1000);

  const candidates = await Lead.find({
    status: LEAD_STATUS.DISPATCHED,
    'sampleDetails.sentDate': { $gte: sevenDaysAgoStart, $lt: sevenDaysAgoEnd },
    reorderReminderSentAt: null,
  });

  let sent = 0;
  for (const lead of candidates) {
    const clientPhone = lead.whatsapp || lead.phone;
    if (!clientPhone) continue;

    const ok = await sendReorderOfferReminder(clientPhone, {
      name: lead.name,
      product: lead.sampleDetails?.product || (lead.productInterest?.[0] || ''),
    }).catch(() => false);

    if (ok) {
      lead.reorderReminderSentAt = new Date();
      await lead.save();
      sent++;
    }
  }

  logger.info(`[ReorderReminder] ${sent} reorder reminders sent`);
};

// Groups low-stock items (both raw materials and finished products live in the
// Product collection, split by isRawMaterial) into one readable digest body
// instead of pinging once per SKU.
const buildStockDigestMessage = (products) => {
  const line = (p) => `• ${p.name} (${p.sku}) — ${p.currentStock}/${p.minStockLevel} ${p.unit}${p.currentStock <= 0 ? ' ⚠️ OUT OF STOCK' : ''}`;
  const section = (label, list) => (list.length ? `${label} (${list.length}):\n${list.map(line).join('\n')}` : '');
  const materials = products.filter((p) => p.isRawMaterial);
  const goods = products.filter((p) => !p.isRawMaterial);
  return [section('📦 Raw Materials', materials), section('🏷️ Products', goods)].filter(Boolean).join('\n\n');
};

const groupByOrg = (products) => {
  const byOrg = {};
  for (const p of products) {
    const key = p.organizationId.toString();
    (byOrg[key] ||= []).push(p);
  }
  return byOrg;
};

const sendStockDigestToRoles = async (recipients, orgId, products, cadenceLabel) => {
  const message = buildStockDigestMessage(products);
  const title = `📦 ${cadenceLabel} Stock Digest — ${products.length} item${products.length !== 1 ? 's' : ''} low`;
  for (const user of recipients) {
    await createNotification({
      organizationId: orgId,
      recipient: user._id,
      title,
      message,
      type: 'inventory',
      priority: products.some((p) => p.currentStock <= 0) ? 'critical' : 'high',
      actionUrl: '/inventory/raw-materials',
      channels: { inApp: true, whatsapp: true },
    }, io);
  }
};

// Every Monday: one consolidated low-stock message to managers (no more per-SKU pings)
const runWeeklyStockDigest = async () => {
  const lowStock = await Product.find({
    isActive: true,
    enableMinStock: true,
    $expr: { $lte: ['$currentStock', '$minStockLevel'] },
  });
  if (!lowStock.length) return logger.info('[StockDigest] Weekly: nothing low, skipping');

  const byOrg = groupByOrg(lowStock);
  for (const [orgId, products] of Object.entries(byOrg)) {
    const managers = await User.find({ organizationId: orgId, role: ROLES.MANAGER, isActive: true });
    if (managers.length) await sendStockDigestToRoles(managers, orgId, products, 'Weekly');
  }
  logger.info(`[StockDigest] Weekly digest sent for ${Object.keys(byOrg).length} org(s)`);
};

// 1st of every month: one consolidated low-stock message to admins/founders
const runMonthlyStockDigest = async () => {
  const lowStock = await Product.find({
    isActive: true,
    enableMinStock: true,
    $expr: { $lte: ['$currentStock', '$minStockLevel'] },
  });
  if (!lowStock.length) return logger.info('[StockDigest] Monthly: nothing low, skipping');

  const byOrg = groupByOrg(lowStock);
  for (const [orgId, products] of Object.entries(byOrg)) {
    const admins = await User.find({
      organizationId: orgId,
      role: { $in: [ROLES.ADMIN, ROLES.FOUNDER, ROLES.CHAIRMAN, ROLES.SUPER_ADMIN] },
      isActive: true,
    });
    if (admins.length) await sendStockDigestToRoles(admins, orgId, products, 'Monthly');
  }
  logger.info(`[StockDigest] Monthly digest sent for ${Object.keys(byOrg).length} org(s)`);
};

const runOverdueInvoiceCheck = async () => {
  const now = new Date();

  // Flip sent/partially_paid invoices past their due date to 'overdue'
  const newlyOverdue = await Invoice.find({
    status: { $in: ['sent', 'partially_paid'] },
    dueDate: { $lt: now },
  });
  for (const inv of newlyOverdue) {
    inv.status = 'overdue';
    await inv.save();
  }

  // Alert Accounts & Finance for every currently-overdue invoice (repeats daily until paid)
  const overdueInvoices = await Invoice.find({ status: 'overdue' });
  for (const inv of overdueInvoices) {
    const daysOverdue = Math.max(1, Math.floor((now - inv.dueDate) / (1000 * 60 * 60 * 24)));
    const financeUsers = await User.find({
      organizationId: inv.organizationId,
      department: 'Accounts & Finance',
      isActive: true,
    });
    for (const u of financeUsers) {
      await createNotification({
        organizationId: inv.organizationId,
        recipient: u._id,
        title: '💰 Invoice Overdue',
        message: `Invoice ${inv.invoiceNumber} for ${inv.client?.name || 'client'} is ${daysOverdue} day(s) overdue. Balance: ₹${(inv.balanceAmount || 0).toLocaleString('en-IN')}`,
        type: 'finance', priority: 'high',
        actionUrl: `/finance/invoices/${inv._id}`,
        reference: { model: 'Invoice', id: inv._id },
        channels: { inApp: true, whatsapp: true },
      }, io);
    }
  }

  logger.info(`[OverdueInvoice] ${newlyOverdue.length} newly overdue, ${overdueInvoices.length} total alerted`);
};

const runActiveClientUpdates = async () => {
  logger.info('[ClientUpdates] Sending daily stage updates to all active leads...');

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const ACTIVE_STAGES = ['Sample', 'In Progress', 'Ready to Dispatch', 'Payment Pending'];

  const leads = await Lead.find({
    status: { $in: ACTIVE_STAGES },
    $or: [{ whatsapp: { $exists: true, $ne: '' } }, { phone: { $exists: true, $ne: '' } }],
  });

  let sent = 0, skipped = 0;
  for (const lead of leads) {
    const phone = lead.whatsapp || lead.phone;
    if (!phone) continue;

    // Skip if a manual update was already sent to this lead today
    if (lead.lastUpdateAt && lead.lastUpdateAt >= todayStart) {
      skipped++;
      continue;
    }

    const lastUpdate = lead.lastUpdateText ||
      (lead.followUps?.length ? [...lead.followUps].reverse()[0]?.notes : null);

    await sendActiveClientStageUpdate(phone, { name: lead.name, stage: lead.status, lastUpdate });
    sent++;
  }

  logger.info(`[ClientUpdates] Daily updates: ${sent} sent, ${skipped} skipped (already updated today)`);
};

const istDayBounds = (reference = new Date()) => {
  const date = reference.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const start = new Date(`${date}T00:00:00+05:30`);
  const end = new Date(`${date}T23:59:59.999+05:30`);
  return { date, start, end };
};

const runRemainderCheck = async ({ organizationId } = {}) => {
  const { date, start, end } = istDayBounds();
  const query = {
    status: { $in: ['Pending', 'Overdue'] },
    dueDate: { $lte: end },
  };
  if (organizationId) query.organizationId = organizationId;

  const reminders = await Remainder.find(query)
    .populate('createdBy', 'firstName lastName name phone whatsapp settings isActive')
    .lean();

  let sent = 0; let skipped = 0; let failed = 0;
  const { sendMessage } = require('./whatsapp.service');
  for (const reminder of reminders) {
    const previouslySent = (reminder.whatsappReminderSentDates || []).some((sentAt) =>
      new Date(sentAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === date);
    if (previouslySent) { skipped += 1; continue; }

    const owner = reminder.createdBy;
    const phone = owner?.whatsapp || owner?.phone;
    const overdue = new Date(reminder.dueDate) < start;
    const state = overdue ? 'OVERDUE' : 'DUE TODAY';
    const message = `*${state} · ${reminder.priority} priority*\n\n${reminder.title}`
      + `${reminder.description ? `\n${reminder.description}` : ''}`
      + `\n\nDue: ${new Date(reminder.dueDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`
      + `\nOpen Backero and mark it Done once completed.`;

    if (overdue && reminder.status !== 'Overdue') {
      await Remainder.updateOne({ _id: reminder._id, status: 'Pending' }, { $set: { status: 'Overdue' } });
    }
    if (!owner?._id || !phone || owner.settings?.notifications?.whatsapp === false) {
      failed += 1;
      continue;
    }

    const delivered = await sendMessage(phone, message);
    if (!delivered) { failed += 1; continue; }
    await Remainder.updateOne(
      { _id: reminder._id, whatsappReminderSentDates: { $not: { $elemMatch: { $gte: start, $lte: end } } } },
      { $push: { whatsappReminderSentDates: new Date() } },
    );
    await createNotification({
      organizationId: reminder.organizationId,
      recipient: owner._id,
      title: `${state}: ${reminder.title}`,
      message: reminder.description || `Reminder due ${overdue ? 'earlier' : 'today'}.`,
      type: 'reminder', priority: reminder.priority.toLowerCase(), actionUrl: '/remainder',
      reference: { model: 'Remainder', id: reminder._id }, channels: { inApp: true, whatsapp: false },
    }, io);
    sent += 1;
  }
  logger.info(`[Remainders] ${date}: ${sent} WhatsApp sent, ${skipped} already sent, ${failed} awaiting WhatsApp/phone setup`);
  return { date, total: reminders.length, sent, skipped, failed };
};

const runDueTodayTaskReminder = async () => {
  logger.info('[DueToday] Sending morning due-today reminders to department groups...');

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const tasks = await Task.find({
    dueDate: { $gte: todayStart, $lte: todayEnd },
    status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED, TASK_STATUS.CANCELLED] },
    isOverdue: false,
  })
    .populate('assignedTo', 'firstName lastName')
    .lean();

  if (tasks.length === 0) {
    logger.info('[DueToday] No tasks due today');
    return;
  }

  // Group by organizationId + department
  const byOrgDept = {};
  for (const task of tasks) {
    const key = `${task.organizationId}__${task.department}`;
    if (!byOrgDept[key]) byOrgDept[key] = { organizationId: task.organizationId, department: task.department, tasks: [] };
    byOrgDept[key].tasks.push(task);
  }

  let sent = 0;
  for (const { organizationId, department, tasks: deptTasks } of Object.values(byOrgDept)) {
    await notifyDepartmentMembers(
      organizationId, department, [],
      sendTasksDueTodaySummary,
      { department, count: deptTasks.length },
    );
    sent++;
  }

  logger.info(`[DueToday] Sent to ${sent} department(s), ${tasks.length} tasks total`);
};

// One short, decision-ready brief for leadership at the start of the day.
// Individual reminders/escalations still go to the actual owner elsewhere;
// this gives Admin + Production Manager the combined business picture.
const runManagementActionBriefing = async (targetPhones = null) => {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  const orgs = await Organization.find({ isActive: true }).select('_id name');

  for (const org of orgs) {
    const [newUncontacted, highPriorityIdle, overdueFollowUps, overdueTasks, lowStock, marketplaceBrief] = await Promise.all([
      Lead.find({
        organizationId: org._id,
        createdAt: { $lt: oneDayAgo },
        $or: [{ lastContactedAt: null }, { lastContactedAt: { $lt: oneDayAgo } }],
        status: { $nin: [LEAD_STATUS.LOST, LEAD_STATUS.WON, LEAD_STATUS.DISPATCHED] },
      }).select('name assignedTo createdAt').sort({ createdAt: 1 }).limit(5).lean(),
      Lead.find({
        organizationId: org._id,
        priority: { $in: ['high', 'critical'] },
        status: { $nin: [LEAD_STATUS.LOST, LEAD_STATUS.WON, LEAD_STATUS.DISPATCHED] },
        $or: [{ lastContactedAt: null, createdAt: { $lt: fourHoursAgo } }, { lastContactedAt: { $lt: fourHoursAgo } }],
      }).select('name priority').sort({ priority: -1, createdAt: 1 }).limit(5).lean(),
      Lead.countDocuments({ organizationId: org._id, nextFollowUpAt: { $lt: now }, status: { $nin: [LEAD_STATUS.LOST, LEAD_STATUS.WON, LEAD_STATUS.DISPATCHED] } }),
      Task.countDocuments({ organizationId: org._id, dueDate: { $lt: now }, status: { $nin: ['Completed', 'Achieved', 'Cancelled'] } }),
      Product.countDocuments({ organizationId: org._id, isActive: true, $expr: { $lte: ['$currentStock', '$minStockLevel'] } }),
      getTodayMarketplaceBrief(org._id),
    ]);

    const sections = [
      `New leads awaiting first contact: ${newUncontacted.length}${newUncontacted.length ? ` (${newUncontacted.map((lead) => lead.name).join(', ')})` : ''}`,
      `High-priority idle leads: ${highPriorityIdle.length}${highPriorityIdle.length ? ` (${highPriorityIdle.map((lead) => lead.name).join(', ')})` : ''}`,
      `Follow-ups overdue: ${overdueFollowUps}`,
      `Tasks overdue: ${overdueTasks}`,
      `Low stock: ${lowStock}`,
      'Marketplace — today\'s verified capture:',
      ...marketplaceBrief.lines,
    ];
    const message = sections.join('\n');
    const briefingCards = [
      { heading: 'Tasks', message: `Overdue tasks: ${overdueTasks}. Review the owner update and due time.` },
      {
        heading: 'Leads & follow-ups',
        message: `New leads awaiting first contact: ${newUncontacted.length}${newUncontacted.length ? ` (${newUncontacted.map((lead) => lead.name).join(', ')})` : ''} • High-priority idle: ${highPriorityIdle.length}${highPriorityIdle.length ? ` (${highPriorityIdle.map((lead) => lead.name).join(', ')})` : ''} • Follow-ups overdue: ${overdueFollowUps}`,
      },
      { heading: 'Operations', message: `Low-stock items: ${lowStock}. Plan replenishment or production where required.` },
      ...marketplaceBrief.lines.map((line) => ({
        heading: line.split('\n')[0].replace(/^[^A-Z0-9]+/, '') || 'Marketplace',
        message: line,
      })),
    ];

    let recipients;
    if (targetPhones?.length) {
      recipients = targetPhones.map((phone) => ({ phone }));
    } else {
      recipients = await User.find({
        organizationId: org._id,
        isActive: true,
        $or: [
          { role: { $in: [ROLES.SUPER_ADMIN, ROLES.CHAIRMAN, ROLES.FOUNDER, ROLES.ADMIN] } },
          { role: ROLES.MANAGER, department: DEPARTMENTS.PRODUCTION },
        ],
      }).select('_id phone whatsapp settings').lean();
    }

    const notifiedNumbers = new Set();
    await Promise.all(recipients.map(async (recipient) => {
      if (recipient._id) {
        await createNotification({
          organizationId: org._id,
          recipient: recipient._id,
          title: 'Daily management action briefing',
          message,
          type: 'system',
          priority: (overdueTasks || overdueFollowUps || highPriorityIdle.length) ? 'high' : 'medium',
          actionUrl: '/dashboard/founder',
          channels: { inApp: true, whatsapp: false },
        }, io);
      }
      const phone = recipient.whatsapp || recipient.phone;
      const numberKey = phoneKey(phone);
      if (phone && numberKey && !notifiedNumbers.has(numberKey) && recipient.settings?.notifications?.whatsapp !== false) {
        notifiedNumbers.add(numberKey);
        await sendBriefingCards(phone, 'Daily Management Briefing', briefingCards);
      }
    }));
  }
};

const runFollowUpReminders = async () => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(23, 59, 59, 999);

  const dueFollowUps = await Lead.find({
    status: { $nin: ['Payment Pending', 'Lost'] },
    assignedTo: { $ne: null },
    nextFollowUpAt: { $gte: new Date(), $lte: tomorrow },
  }).populate('assignedTo', 'firstName lastName');

  for (const lead of dueFollowUps) {
    await createNotification({
      organizationId: lead.organizationId,
      recipient: lead.assignedTo._id,
      title: '📞 Follow-up Reminder',
      message: `Follow up with "${lead.name}" (${lead.phone}) is scheduled soon.`,
      type: 'crm',
      priority: 'medium',
      actionUrl: `/crm/leads/${lead._id}`,
      reference: { model: 'Lead', id: lead._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  logger.info(`Follow-up reminders sent for ${dueFollowUps.length} leads`);
};

const runDailyReport = async (targetPhones = null) => {
  logger.info('Generating 9 PM daily reports...');
  const orgs = await Organization.find({ isActive: true });

  for (const org of orgs) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayEnd = new Date(today);
    todayEnd.setHours(23, 59, 59, 999);

    const safe = (p) => p.catch(() => null);

    const [
      tasksCompleted,
      tasksOverdue,
      tasksPendingApproval,
      tasksInProgress,
      totalTasks,
      newLeadsToday,
      leadsWonToday,
      activeLeads,
      leadStageStats,
      leadsUpdatedToday,
      overdueLeadFollowUps,
      staleLeadsFiveDays,
      todayIncome,
      todayExpense,
      lowStockCount,
      activeProductionOrders,
      topPerformer,
      departmentStats,
      marketplaceToday,
      platformListings,
      marketplacePlans,
      platformProgress,
      liveAutomationData,
      marketplaceSnapshots,
      completedByEmployee,
      inProgressByEmployee,
      updatesByEmployee,
    ] = await Promise.all([
      safe(Task.countDocuments({ organizationId: org._id, status: 'Completed', completedAt: { $gte: today } })),
      safe(Task.countDocuments({ organizationId: org._id, dueDate: { $lt: new Date() }, status: { $nin: ['Completed', 'Achieved', 'Cancelled'] } })),
      safe(Task.countDocuments({ organizationId: org._id, status: 'Approval Pending' })),
      safe(Task.countDocuments({ organizationId: org._id, status: 'In Progress' })),
      safe(Task.countDocuments({ organizationId: org._id, status: { $nin: ['Completed', 'Achieved', 'Cancelled'] } })),
      safe(require('../models/Lead').countDocuments({ organizationId: org._id, createdAt: { $gte: today, $lte: todayEnd } })),
      safe(require('../models/Lead').countDocuments({ organizationId: org._id, status: 'Payment Pending', updatedAt: { $gte: today } })),
      safe(require('../models/Lead').countDocuments({ organizationId: org._id, status: { $nin: ['Payment Pending', 'Lost'] } })),
      safe(require('../models/Lead').aggregate([
        { $match: { organizationId: org._id } },
        { $group: { _id: { $ifNull: ['$status', 'Unstaged'] }, count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
      ])),
      safe(require('../models/Lead').countDocuments({
        organizationId: org._id,
        $or: [
          { lastContactedAt: { $gte: today, $lte: todayEnd } },
          { updatedAt: { $gte: today, $lte: todayEnd } },
        ],
      })),
      safe(require('../models/Lead').countDocuments({
        organizationId: org._id,
        status: { $nin: ['Lost', 'Dispatched'] },
        nextFollowUpAt: { $lt: new Date() },
      })),
      safe(require('../models/Lead').countDocuments({
        organizationId: org._id,
        status: { $nin: ['Lost', 'Dispatched'] },
        $or: [
          { lastContactedAt: { $lt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) } },
          { lastContactedAt: null, createdAt: { $lt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) } },
        ],
      })),
      safe(Transaction.aggregate([
        { $match: { organizationId: org._id, type: 'income', date: { $gte: today, $lte: todayEnd } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ])),
      safe(Transaction.aggregate([
        { $match: { organizationId: org._id, type: 'expense', date: { $gte: today, $lte: todayEnd } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ])),
      safe(Product.countDocuments({ organizationId: org._id, isActive: true, $expr: { $lte: ['$currentStock', '$minStockLevel'] } })),
      safe(require('../models/ProductionOrder').countDocuments({ organizationId: org._id, status: { $in: ['In Production', 'Quality Check', 'Packaging'] } })),
      safe(Task.aggregate([
        { $match: { organizationId: org._id, status: 'Completed', completedAt: { $gte: today } } },
        { $group: { _id: '$assignedTo', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 1 },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
        { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      ])),
      // Department-wise breakdown: total, by-status counts, subtask count, nearest due date
      safe(Task.aggregate([
        { $match: { organizationId: org._id, status: { $nin: ['Cancelled'] } } },
        { $group: {
          _id: '$department',
          total:        { $sum: 1 },
          completed:    { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
          inProgress:   { $sum: { $cond: [{ $eq: ['$status', 'In Progress'] }, 1, 0] } },
          overdue:      { $sum: { $cond: [{ $and: [{ $not: [{ $in: ['$status', ['Completed', 'Achieved', 'Cancelled']] }] }, { $lt: ['$dueDate', new Date()] }] }, 1, 0] } },
          pending:      { $sum: { $cond: [{ $in: ['$status', ['Pending', 'Assigned']] }, 1, 0] } },
          subtaskCount: { $sum: { $size: { $ifNull: ['$subTasks', []] } } },
          nearestDue:   { $min: '$dueDate' },
        }},
        { $addFields: { department: '$_id' } },
        { $sort: { department: 1 } },
      ])),
      // Today's marketplace aggregate
      safe(MarketplaceDaily.findOne({ organizationId: org._id, date: { $gte: today, $lte: todayEnd } }).lean()),
      // Live Automation platform snapshots (Flipkart, Meesho, Snapdeal revenue/orders)
      safe((async () => {
        const snapshots = {};
        // Marketplace collectors store the single Backero seller account's
        // snapshots globally, not per organisation. Selecting by organisation
        // here returned nothing and made the daily report look empty.
        const docs = await MarketflowSnapshot.find({}).sort({ syncedAt: -1 }).lean();
        for (const doc of docs) {
          if (snapshots[doc.platform]) continue;
          const revenue = doc.data?.account_metrics?.home?.sales_today || doc.data?.kpis?.revenue_today || 0;
          const orders = doc.data?.account_metrics?.home?.orders_today || doc.data?.kpis?.orders_7d || 0;
          if (revenue || orders) snapshots[doc.platform] = { revenue, orders, platform: doc.platform };
        }
        return snapshots;
      })()),
      // Daily seller snapshots are organization-bound and preserve the real
      // capture date/metric basis. They are the only source for WhatsApp KPIs.
      safe(getLatestMarketplaceSnapshots(org._id)),
      // Active product listings per platform
      safe(Product.aggregate([
        { $match: { organizationId: org._id, isActive: true, 'marketplaceListings.0': { $exists: true } } },
        { $unwind: '$marketplaceListings' },
        { $match: { 'marketplaceListings.isActive': true } },
        { $group: { _id: '$marketplaceListings.platform', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ])),
      // Marketplace plans (all platforms)
      safe(MarketplacePlan.find({ organizationId: org._id }).lean()),
      // Latest progress per platform (highest week with data)
      safe(MarketplacePlanProgress.aggregate([
        { $match: { organizationId: org._id } },
        { $sort: { week: -1 } },
        { $group: { _id: '$platform', latestDoc: { $first: '$$ROOT' } } },
      ])),
      // Who completed what today
      safe(Task.aggregate([
        { $match: { organizationId: org._id, status: 'Completed', completedAt: { $gte: today, $lte: todayEnd }, assignedTo: { $ne: null } } },
        { $group: { _id: '$assignedTo', titles: { $push: '$title' } } },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
        { $unwind: '$user' },
        { $project: { _id: 0, userId: '$_id', name: { $concat: ['$user.firstName', ' ', '$user.lastName'] }, department: '$user.department', titles: 1 } },
      ])),
      // What everyone is currently working on
      safe(Task.aggregate([
        { $match: { organizationId: org._id, status: 'In Progress', assignedTo: { $ne: null } } },
        { $group: { _id: '$assignedTo', titles: { $push: '$title' } } },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
        { $unwind: '$user' },
        { $project: { _id: 0, userId: '$_id', name: { $concat: ['$user.firstName', ' ', '$user.lastName'] }, department: '$user.department', titles: 1 } },
      ])),
      // Daily-update comments posted today, per author
      safe(Task.aggregate([
        { $match: { organizationId: org._id } },
        { $unwind: '$comments' },
        { $match: { 'comments.type': 'daily_update', 'comments.createdAt': { $gte: today, $lte: todayEnd } } },
        { $group: { _id: '$comments.author', count: { $sum: 1 } } },
      ])),
    ]);

    const topP = (topPerformer || [])[0];
    const topPerformerName = topP?.user ? `${topP.user.firstName} ${topP.user.lastName}` : null;
    const reportDate = today.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const todayDayKey = dayNames[today.getDay()];
    const progressByPlatform = {};
    for (const p of (platformProgress || [])) progressByPlatform[p._id] = p.latestDoc;

    const platformPlanSummary = (marketplacePlans || []).map((plan) => {
      const prog = progressByPlatform[plan.platform];
      const currentWeekNum = prog ? prog.week : (plan.weeks.length > 0 ? 1 : null);
      const weekData = plan.weeks.find((w) => w.week === currentWeekNum) || plan.weeks[0] || null;
      const todayTasks = weekData?.specific?.[todayDayKey] || [];
      const checkedIds = prog?.days?.[todayDayKey]?.checked || [];
      return {
        platform: plan.platform,
        currentWeek: currentWeekNum,
        weekName: weekData?.name || '',
        focus: weekData?.focus || '',
        mustNonNeg: weekData?.mustNonNeg || '',
        totalWeeks: plan.weeks.length,
        todayTasks,
        checkedCount: checkedIds.length,
        totalTodayTasks: todayTasks.length,
      };
    });

    // Single-line, per-platform plan progress for the WhatsApp marketplace message —
    // template params can't contain newlines, so this stays " · "-joined, not one-per-line
    // like the PDF. Capped to 6 platforms / 300 chars as a safety margin against Meta's
    // template body length limit.
    let platformSummaryLine = platformPlanSummary
      .slice(0, 6)
      .map((p) => `${p.platform} Wk${p.currentWeek ?? '-'}/${p.totalWeeks} ${p.checkedCount}/${p.totalTodayTasks} done`)
      .join(' · ');
    if (platformSummaryLine.length > 300) platformSummaryLine = `${platformSummaryLine.slice(0, 297)}...`;

    // Merge completed / in-progress / updates into one per-employee activity list
    const activityByUser = {};
    const getRow = (userId, name, department) => (activityByUser[userId] ||= { userId, name, department, completedTitles: [], inProgressTitles: [], updateCount: 0 });
    for (const row of (completedByEmployee || [])) getRow(row.userId, row.name, row.department).completedTitles = row.titles;
    for (const row of (inProgressByEmployee || [])) {
      const r = getRow(row.userId, row.name, row.department);
      r.inProgressTitles = row.titles;
      r.department = r.department || row.department;
    }
    for (const row of (updatesByEmployee || [])) {
      if (activityByUser[row._id]) activityByUser[row._id].updateCount = row.count;
    }
    const employeeActivity = Object.values(activityByUser)
      .sort((a, b) => (b.completedTitles.length - a.completedTitles.length) || (b.updateCount - a.updateCount))
      .slice(0, 15);

    const reportData = {
      orgName: org.name,
      date: reportDate,
      tasksCompleted: tasksCompleted || 0,
      tasksOverdue: tasksOverdue || 0,
      tasksPendingApproval: tasksPendingApproval || 0,
      tasksInProgress: tasksInProgress || 0,
      totalTasks: totalTasks || 0,
      newLeadsToday: newLeadsToday || 0,
      leadsWonToday: leadsWonToday || 0,
      activeLeads: activeLeads || 0,
      leadStageStats: leadStageStats || [],
      leadsUpdatedToday: leadsUpdatedToday || 0,
      overdueLeadFollowUps: overdueLeadFollowUps || 0,
      staleLeadsFiveDays: staleLeadsFiveDays || 0,
      incomeToday: (todayIncome || [])[0]?.total || 0,
      expenseToday: (todayExpense || [])[0]?.total || 0,
      lowStockCount: lowStockCount || 0,
      activeProductionOrders: activeProductionOrders || 0,
      topPerformerName,
      topPerformerCount: topP?.count || 0,
      departmentStats: departmentStats || [],
      marketplaceToday: marketplaceToday || null,
      platformListings: platformListings || [],
      platformPlanSummary,
      platformSummaryLine,
      liveAutomationData: liveAutomationData || {},
      employeeActivity,
    };

    // Generate PDF (best-effort — don't block sending if PDF fails)
    let pdfResult = null;
    try {
      pdfResult = await generateDailyReportPDF(reportData);
      logger.info(`Daily report PDF saved: ${pdfResult.fileName}`);
    } catch (pdfErr) {
      logger.error(`PDF generation failed: ${pdfErr.message}`);
    }

    const legacyPlatformRevenueBreakdown = Object.values(liveAutomationData || {})
      .map((p) => `${p.platform}: ₹${p.revenue} (${p.orders} orders)`)
      .join(' | ');

    const marketplaceReportData = {
      date: reportDate,
      ...(reportData.marketplaceToday || {}),
      platformSummaryLine: reportData.platformSummaryLine,
      platformRevenueBreakdown: legacyPlatformRevenueBreakdown || 'No live data',
    };
    const snapshotsByPlatform = new Map((marketplaceSnapshots || []).map((snapshot) => [snapshot.platform, snapshot]));
    const marketplaceLines = MARKETPLACE_ORDER.map((platform) => {
      const snapshot = snapshotsByPlatform.get(platform);
      return snapshot
        ? formatMarketplaceCapture(snapshot)
        : `• ${platform.toUpperCase()}: no verified capture has been saved yet`;
    });
    const platformRevenueBreakdown = marketplaceLines.join('\n');
    const dailyLeadershipSummary = [
      `Tasks: ${reportData.tasksCompleted} completed | ${reportData.tasksInProgress} active | ${reportData.tasksOverdue} overdue`,
      `Leads: ${reportData.newLeadsToday} new | ${reportData.leadsUpdatedToday} updated | ${reportData.activeLeads} active`,
      `Follow-ups: ${reportData.overdueLeadFollowUps} overdue | ${reportData.staleLeadsFiveDays} stale (5+ days)`,
      `Operations: ${reportData.lowStockCount} low stock | ${reportData.activeProductionOrders} in production`,
      'Marketplace — latest verified captures (each card shows its capture date):',
      ...marketplaceLines,
    ].join('\n');

    const dailyLeadershipCards = [
      {
        heading: 'Tasks',
        message: `Completed: ${reportData.tasksCompleted} • Active: ${reportData.tasksInProgress} • Overdue: ${reportData.tasksOverdue}`,
      },
      {
        heading: 'Leads & follow-ups',
        message: `New: ${reportData.newLeadsToday} • Updated: ${reportData.leadsUpdatedToday} • Active: ${reportData.activeLeads} • Follow-ups overdue: ${reportData.overdueLeadFollowUps} • Stale 5+ days: ${reportData.staleLeadsFiveDays}`,
      },
      {
        heading: 'Operations',
        message: `Low stock: ${reportData.lowStockCount} • In production: ${reportData.activeProductionOrders}`,
      },
      ...marketplaceLines.map((line) => ({
        heading: line.split('\n')[0].replace(/^[^A-Z0-9]+/, '') || 'Marketplace',
        message: line,
      })),
    ];

    if (targetPhones && targetPhones.length > 0) {
      const targetPhoneKeys = new Set();
      for (const phone of targetPhones) {
        const key = phoneKey(phone);
        if (!key || targetPhoneKeys.has(key)) continue;
        targetPhoneKeys.add(key);
        await sendBriefingCards(phone, `Daily Leadership Digest ${reportDate}`, dailyLeadershipCards);
        if (pdfResult) await sendDailyReportPDF(phone, pdfResult.buffer, pdfResult.fileName, reportDate).catch((err) => logger.error(`[DailyReport] PDF send failed for +${phone}: ${err.message}`));
      }
    } else {
      const admins = await User.find({
        organizationId: org._id,
        role: { $in: [ROLES.SUPER_ADMIN, ROLES.CHAIRMAN, ROLES.FOUNDER, ROLES.ADMIN] },
        isActive: true,
      }).select('firstName lastName phone whatsapp');

      const summaryMsg = `Daily Report: ${tasksCompleted || 0} completed, ${tasksOverdue || 0} overdue, ₹${(reportData.incomeToday || 0).toLocaleString('en-IN')} income today.`;

      const deliveredReportNumbers = new Set();
      for (const admin of admins) {
        await createNotification({
          organizationId: org._id,
          recipient: admin._id,
          title: `📊 Daily Report — ${reportDate}`,
          message: summaryMsg,
          type: 'system',
          priority: (tasksOverdue || 0) > 5 ? 'high' : 'medium',
          actionUrl: '/dashboard/founder',
          // The complete WhatsApp digest is sent explicitly below. Prevent the
          // in-app notification helper from generating a duplicate message.
          channels: { inApp: true, whatsapp: false },
        }, io);

        const adminPhone = admin.whatsapp || admin.phone;
        const adminPhoneKey = phoneKey(adminPhone);
        if (adminPhone && adminPhoneKey && !deliveredReportNumbers.has(adminPhoneKey)) {
          deliveredReportNumbers.add(adminPhoneKey);
          await sendBriefingCards(adminPhone, `Daily Leadership Digest ${reportDate}`, dailyLeadershipCards);
          if (pdfResult) await sendDailyReportPDF(adminPhone, pdfResult.buffer, pdfResult.fileName, reportDate).catch((err) => logger.error(`[DailyReport] PDF send failed for +${adminPhone}: ${err.message}`));
        }
      }
    }

    logger.info(`Daily report sent for org: ${org.name}`);
  }
};

// ── Weekly team reward check ────────────────────────────────────────────────
// A department qualifies for a week if every active member had zero late/
// overdue tasks and posted a daily update on every day they had active work.
// Qualification only flags a TeamReward for admin review — nothing is
// auto-granted, and one member missing either condition disqualifies the
// whole department for that week.
const TEAM_REWARD_TERMINAL_STATUSES = ['Completed', 'Achieved', 'Cancelled'];
const DAY_MS = 24 * 60 * 60 * 1000;

const evaluateDepartmentWeek = async (org, deptName, weekStart, weekEnd, now) => {
  const members = await User.find({ organizationId: org._id, department: deptName, isActive: true }).select('_id');
  if (!members.length) return null;
  const memberIds = members.map((m) => m._id);

  const tasks = await Task.find({
    organizationId: org._id,
    department: deptName,
    assignedTo: { $in: memberIds },
    createdAt: { $lte: weekEnd },
    $or: [{ completedAt: null }, { completedAt: { $gte: weekStart } }],
  }).select('assignedTo dueDate completedAt status createdAt comments').lean();

  // 1) Any task completed late, or still open & overdue with its due date inside the week
  const lateTask = tasks.find((t) => {
    if (t.completedAt && t.dueDate) return new Date(t.completedAt) > new Date(t.dueDate);
    if (!TEAM_REWARD_TERMINAL_STATUSES.includes(t.status) && t.dueDate) {
      const due = new Date(t.dueDate);
      return due < now && due >= weekStart && due <= weekEnd;
    }
    return false;
  });
  if (lateTask) return { qualified: false };

  // 2) Every member must post a daily update on every day they had active (non-Pending) work
  for (const memberId of memberIds) {
    const memberTasks = tasks.filter((t) => String(t.assignedTo) === String(memberId));
    if (!memberTasks.length) continue;

    for (let dayStart = new Date(weekStart); dayStart <= weekEnd; dayStart = new Date(dayStart.getTime() + DAY_MS)) {
      const dayEnd = new Date(Math.min(dayStart.getTime() + DAY_MS - 1, now.getTime()));
      if (dayEnd < dayStart) break; // day hasn't happened yet

      const hadActiveTaskThatDay = memberTasks.some((t) =>
        t.status !== 'Pending' &&
        new Date(t.createdAt) <= dayEnd &&
        (!t.completedAt || new Date(t.completedAt) >= dayStart)
      );
      if (!hadActiveTaskThatDay) continue;

      const postedUpdate = memberTasks.some((t) => (t.comments || []).some((c) =>
        c.type === 'daily_update' && String(c.author) === String(memberId) &&
        new Date(c.createdAt) >= dayStart && new Date(c.createdAt) <= dayEnd
      ));
      if (!postedUpdate) return { qualified: false };
    }
  }

  // 3) Marketplace only: every platform's checklist for its current plan week must be
  // fully checked off. MarketplacePlanProgress isn't timestamped per-day, so this checks
  // completion, not exact day-by-day punctuality — same granularity the daily report uses.
  if (deptName === 'Marketplace' && !(await evaluateMarketplacePlanCompliance(org))) {
    return { qualified: false };
  }

  return { qualified: true, memberIds, tasksChecked: tasks.length };
};

const PLAN_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const evaluateMarketplacePlanCompliance = async (org) => {
  const plans = await MarketplacePlan.find({ organizationId: org._id }).lean();
  if (!plans.length) return true; // no platform plans configured — nothing to gate on

  for (const plan of plans) {
    if (!plan.weeks?.length) continue;
    const latestProgress = await MarketplacePlanProgress.findOne({ organizationId: org._id, platform: plan.platform })
      .sort({ week: -1 }).lean();
    const weekNum = latestProgress ? latestProgress.week : plan.weeks[0].week;
    const weekPlan = plan.weeks.find((w) => w.week === weekNum) || plan.weeks[0];

    for (const day of PLAN_DAYS) {
      const dayTasks = weekPlan.specific?.[day] || [];
      if (!dayTasks.length) continue;
      const checkedForDay = new Set(latestProgress?.days?.[day]?.checked || []);
      if (!dayTasks.every((t) => checkedForDay.has(t.id))) return false;
    }
  }
  return true;
};

// Reward period is 2 weeks (twice a month), not 1 — evaluateDepartmentWeek's day-loop
// already handles any period length generically. Periods are anchored to a fixed epoch
// Monday so they land on stable 14-day boundaries no matter when the cron actually fires;
// the cron below still fires weekly, but the unique (department, weekStart) index means
// it only finds a *new* completed period — and creates a TeamReward for it — once every
// two weeks, no-opping quietly on the off week.
const REWARD_PERIOD_EPOCH = new Date('2024-01-01T00:00:00.000Z'); // a Monday
const REWARD_PERIOD_DAYS = 14;
const REWARD_PERIOD_MS = REWARD_PERIOD_DAYS * DAY_MS;

const runWeeklyTeamRewardCheck = async () => {
  logger.info('[TeamReward] Running biweekly qualification check...');
  const now = new Date();
  const periodsElapsed = Math.floor((now.getTime() - REWARD_PERIOD_EPOCH.getTime()) / REWARD_PERIOD_MS);
  const currentPeriodStart = new Date(REWARD_PERIOD_EPOCH.getTime() + periodsElapsed * REWARD_PERIOD_MS);
  const weekStart = new Date(currentPeriodStart.getTime() - REWARD_PERIOD_MS); // last COMPLETED period
  const weekEnd = new Date(currentPeriodStart.getTime() - 1);

  const orgs = await Organization.find({ isActive: true });

  for (const org of orgs) {
    const deptNames = (await Task.distinct('department', { organizationId: org._id })).filter(Boolean);

    for (const deptName of deptNames) {
      const exists = await TeamReward.findOne({ organizationId: org._id, department: deptName, weekStart });
      if (exists) continue;

      const result = await evaluateDepartmentWeek(org, deptName, weekStart, weekEnd, now).catch((err) => {
        logger.error(`[TeamReward] eval failed for ${org.name}/${deptName}: ${err.message}`);
        return null;
      });
      if (!result?.qualified) continue;

      await TeamReward.create({
        organizationId: org._id,
        department: deptName,
        weekStart,
        weekEnd,
        memberIds: result.memberIds,
        tasksChecked: result.tasksChecked,
      });

      const reviewers = await User.find({
        organizationId: org._id,
        isActive: true,
        $or: [
          { department: deptName, role: { $in: [ROLES.MANAGER, ROLES.TEAM_LEAD] } },
          { role: { $in: [ROLES.ADMIN, ROLES.FOUNDER, ROLES.CHAIRMAN, ROLES.SUPER_ADMIN] } },
        ],
      }).select('_id');

      await bulkCreateNotifications(reviewers.map((r) => r._id), {
        organizationId: org._id,
        title: `🏆 ${deptName} earned a team reward`,
        message: `Every member of ${deptName} hit their tasks and daily updates on time these last 2 weeks — review and grant their reward.`,
        type: 'reward',
        priority: 'medium',
        actionUrl: '/management/team-rewards',
        channels: { inApp: true, whatsapp: true },
      }, io);

      logger.info(`[TeamReward] ${deptName} qualified for ${org.name}, period of ${weekStart.toDateString()} - ${weekEnd.toDateString()}`);
    }
  }
};

// Send daily reminders to admins for pending remainders
const runAdminRemindersCheck = async () => {
  try {
    logger.info('Running admin reminders check...');
    const Remainder = require('../models/Remainder');

    const orgs = await Organization.find({ isActive: true }).lean();

    for (const org of orgs) {
      // Get all pending reminders
      const reminders = await Remainder.find({
        organizationId: org._id,
        status: 'Pending',
        dueDate: { $lte: new Date(new Date().getTime() + 7 * 24 * 60 * 60 * 1000) } // Due within 7 days
      }).sort({ dueDate: 1 }).lean();

      if (reminders.length === 0) continue;

      // Get all admins in this org
      const admins = await User.find({
        organizationId: org._id,
        role: { $in: ['admin', 'super_admin', 'founder', 'chairman'] },
        isActive: true
      }).select('phone whatsapp settings');

      // Send reminders to each admin
      for (const admin of admins) {
        const waPhone = admin.whatsapp || admin.phone;
        if (!waPhone || admin.settings?.notifications?.whatsapp === false) continue;

        const reminderText = reminders.map((r, idx) => {
          const daysLeft = Math.ceil((new Date(r.dueDate) - new Date()) / (1000 * 60 * 60 * 24));
          return `${idx + 1}. ${r.title} (${r.type}) - Due in ${daysLeft} days`;
        }).join('\n');

        const message = `📋 *Pending Reminders*\n\n${reminderText}\n\nPlease complete these tasks today!`;

        try {
          const { sendMessage } = require('./whatsapp.service');
          await sendMessage(waPhone, message);

          // Update reminderSentDates for all reminders
          await Promise.all(reminders.map(r =>
            Remainder.findByIdAndUpdate(r._id, {
              $push: { reminderSentDates: new Date() }
            })
          ));
        } catch (err) {
          logger.error(`Failed to send reminder to ${waPhone}:`, err.message);
        }
      }
    }

    logger.info('Admin reminders check completed');
  } catch (error) {
    logger.error('Error in runAdminRemindersCheck:', error);
  }
};

module.exports = {
  startAutomationEngine, runOverdueTaskCheck, runTaskUpdateSlaCheck, runWeeklyStockDigest, runMonthlyStockDigest,
  runOverdueInvoiceCheck, runDailyReport, runManagementActionBriefing, runOverdueFollowUpCheck, runStaleLedCheck,
  runLongUnfollowedClientDigest, runWeeklyTeamRewardCheck, runAdminRemindersCheck, runReorderReminderCheck,
  runRemainderCheck,
  // Kept explicit so the report's real-data formatting can be protected by
  // unit tests without exposing it through an HTTP endpoint.
  __testOnly: { marketplaceKpis, formatMarketplaceLine },
};
