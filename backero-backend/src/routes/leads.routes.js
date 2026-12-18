const router = require('express').Router();
const Lead = require('../models/Lead');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { asyncHandler, sendSuccess } = require('../utils/helpers');
const { createNotification } = require('../services/notification.service');
const whatsappCloud = require('../services/whatsappCloud.service');
const logger = require('../utils/logger');
const { validateUniqueLeadContacts } = require('../services/leadContact.service');

// Create new lead
router.post('/', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { name, email, phone, whatsappPhone, company, source, productInterest, budget, timeline } = req.body;

  if (!name || !phone) {
    return res.status(400).json({ error: 'name and phone are required' });
  }

  const contactError = await validateUniqueLeadContacts(req.user.organizationId, {
    phone,
    whatsapp: whatsappPhone || phone,
  });
  if (contactError) return res.status(409).json({ error: contactError.message });

  const lead = await Lead.create({
    organizationId: req.user.organizationId,
    name,
    email,
    phone,
    whatsapp: whatsappPhone || phone,
    company,
    source: source || 'website',
    productInterest: productInterest || [],
    budget,
    timeline,
    createdBy: req.user._id,
    assignedTo: req.user._id,
    stageHistory: [{
      stage: 'new',
      enteredAt: new Date(),
      notes: 'Lead created',
    }],
  });

  // Get all managers and admins
  const managers = await require('../models/User').find({
    organizationId: req.user.organizationId,
    role: { $in: ['admin', 'manager'] },
  });

  // Send in-app notification
  for (const manager of managers) {
    await createNotification(
      {
        organizationId: req.user.organizationId,
        recipient: manager._id,
        title: `🆕 NEW LEAD: ${name}`,
        message: `Company: ${company || 'N/A'}\nPhone: ${phone}\nInterest: ${productInterest.join(', ') || 'General'}\n\nTap to contact`,
        type: 'escalation',
        priority: 'high',
        channels: { inApp: true },
      },
      null
    );
  }

  // Send WhatsApp to production manager
  const prodManagers = managers.filter(m => m.role === 'manager' || m.role === 'admin');
  for (const pm of prodManagers) {
    if (pm.phone) {
      const whatsappText = `🆕 NEW LEAD ALERT\n\n*${name}*\nPhone: ${phone}\nCompany: ${company || 'N/A'}\nInterest: ${productInterest.join(', ') || 'General inquiry'}\n\nSTAGE: New\n\nPlease follow up immediately!`;

      await whatsappCloud.sendText(pm.phone, whatsappText).catch(err => {
        logger.error(`[Lead] WhatsApp notification failed for ${pm.phone}: ${err.message}`);
      });
    }
  }

  logger.info(`[Lead] New lead created: ${name} (${phone})`);
  sendSuccess(res, { lead }, 'New lead created', 201);
}));

// Get all leads
router.get('/', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { stage, status, search, assignedTo } = req.query;
  const filter = { organizationId: req.user.organizationId };

  if (stage) filter.stage = stage;
  if (status) filter.status = status;
  if (assignedTo) filter.assignedTo = assignedTo;
  if (search) {
    filter.$or = [
      { name: { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } },
      { phone: { $regex: search, $options: 'i' } },
      { company: { $regex: search, $options: 'i' } },
    ];
  }

  const leads = await Lead.find(filter)
    .populate('assignedTo', 'email name')
    .sort('-createdAt');

  const stageCounts = await Lead.aggregate([
    { $match: { organizationId: req.user.organizationId } },
    { $group: { _id: '$stage', count: { $sum: 1 } } },
  ]);

  sendSuccess(res, { leads, stageCounts, total: leads.length });
}));

// Get single lead
router.get('/:id', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const lead = await Lead.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
  }).populate('assignedTo', 'email name phone');

  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  sendSuccess(res, { lead });
}));

// Update lead stage
router.patch('/:id/stage', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { newStage, notes } = req.body;

  const lead = await Lead.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
  });

  if (!lead) return res.status(404).json({ error: 'Lead not found' });

  const previousStage = lead.stage;

  // Exit previous stage
  const currentStageHistory = lead.stageHistory[lead.stageHistory.length - 1];
  if (currentStageHistory) {
    currentStageHistory.exitedAt = new Date();
  }

  // Enter new stage
  lead.stage = newStage;
  lead.stageHistory.push({
    stage: newStage,
    enteredAt: new Date(),
    notes,
  });

  lead.lastContactDate = new Date();
  lead.followupCount += 1;
  lead.updatedAt = new Date();

  await lead.save();

  // Get all managers
  const managers = await require('../models/User').find({
    organizationId: req.user.organizationId,
    role: { $in: ['admin', 'manager'] },
  });

  // Send in-app notification
  for (const manager of managers) {
    await createNotification(
      {
        organizationId: req.user.organizationId,
        recipient: manager._id,
        title: `📊 Lead Updated: ${lead.name}`,
        message: `Stage: ${previousStage} → ${newStage}\nNotes: ${notes || 'No notes added'}\n\nTotal follow-ups: ${lead.followupCount}`,
        type: 'escalation',
        priority: 'medium',
        channels: { inApp: true },
      },
      null
    );
  }

  // Send WhatsApp to all managers
  for (const manager of managers) {
    if (manager.phone) {
      const whatsappText = `📊 LEAD UPDATE: *${lead.name}*\n\nStage Change:\n${previousStage.toUpperCase()} → ${newStage.toUpperCase()}\n\nNotes: ${notes || 'No notes'}\nFollow-ups: ${lead.followupCount}`;

      await whatsappCloud.sendText(manager.phone, whatsappText).catch(err => {
        logger.error(`[Lead] WhatsApp update notification failed: ${err.message}`);
      });
    }
  }

  logger.info(`[Lead] Stage updated: ${lead.name} (${previousStage} → ${newStage})`);
  sendSuccess(res, { lead }, `Lead moved to ${newStage}`);
}));

// Mark lead as converted to client journey
router.patch('/:id/convert', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { clientJourneyId, conversionValue } = req.body;

  const lead = await Lead.findOneAndUpdate(
    { _id: req.params.id, organizationId: req.user.organizationId },
    {
      status: 'closed',
      stage: 'converted',
      convertedToClientJourneyId: clientJourneyId,
      conversionDate: new Date(),
      conversionValue,
    },
    { new: true }
  );

  if (!lead) return res.status(404).json({ error: 'Lead not found' });

  logger.info(`[Lead] Lead converted: ${lead.name}`);
  sendSuccess(res, { lead }, 'Lead converted to client journey');
}));

// Get stalled leads (stuck in stage > 7 days)
router.get('/stalled', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const stalledLeads = await Lead.find({
    organizationId: req.user.organizationId,
    status: 'active',
    lastContactDate: { $lt: sevenDaysAgo },
  }).sort('lastContactDate');

  sendSuccess(res, { leads: stalledLeads, count: stalledLeads.length });
}));

module.exports = router;
