const router = require('express').Router();
const ClientJourney = require('../models/ClientJourney');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { asyncHandler, sendSuccess } = require('../utils/helpers');
const { createNotification } = require('../services/notification.service');

router.use(authenticate, orgIsolation);

// Get all client journeys with filtering
router.get('/', asyncHandler(async (req, res) => {
  const { stage, search, sort = '-createdAt' } = req.query;
  const filter = { organizationId: req.user.organizationId, isActive: true };

  if (stage) filter.currentStage = stage;
  if (search) {
    filter.$or = [
      { clientName: { $regex: search, $options: 'i' } },
      { clientEmail: { $regex: search, $options: 'i' } },
      { clientPhone: { $regex: search, $options: 'i' } },
    ];
  }

  const journeys = await ClientJourney.find(filter)
    .sort(sort)
    .select('clientName clientEmail clientPhone currentStage progressPercentage lastFollowupDate nextFollowupDate daysInCurrentStage createdAt');

  const stageCounts = await ClientJourney.aggregate([
    { $match: { organizationId: req.user.organizationId, isActive: true } },
    { $group: { _id: '$currentStage', count: { $sum: 1 } } },
  ]);

  sendSuccess(res, { journeys, stageCounts, total: journeys.length });
}));

// Get single client journey
router.get('/:id', asyncHandler(async (req, res) => {
  const journey = await ClientJourney.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
  });

  if (!journey) return res.status(404).json({ error: 'Journey not found' });
  sendSuccess(res, { journey });
}));

// Create new client journey
router.post('/', asyncHandler(async (req, res) => {
  const { clientId, clientName, clientEmail, clientPhone, expectedCompletionDate } = req.body;

  const journey = await ClientJourney.create({
    organizationId: req.user.organizationId,
    clientId,
    clientName,
    clientEmail,
    clientPhone,
    expectedCompletionDate,
    history: [
      {
        stage: 'kyc',
        action: 'Journey started',
        changedBy: req.user._id,
      },
    ],
  });

  // Create notification
  await createNotification(
    {
      organizationId: req.user.organizationId,
      recipient: req.user._id,
      title: `🆕 New Client Journey Started`,
      message: `Client: ${clientName}\nStage: KYC\n\nBegin KYC verification process.`,
      type: 'escalation',
      priority: 'high',
      channels: { inApp: true },
    },
    null
  );

  sendSuccess(res, { journey }, 'Journey created', 201);
}));

// Update journey stage
router.patch('/:id/stage', asyncHandler(async (req, res) => {
  const { newStage, notes, stageData } = req.body;

  const journey = await ClientJourney.findOne({
    _id: req.params.id,
    organizationId: req.user.organizationId,
  });

  if (!journey) return res.status(404).json({ error: 'Journey not found' });

  const previousStage = journey.currentStage;

  // Update stage data
  if (stageData) {
    journey.stages[newStage] = { ...journey.stages[newStage], ...stageData };
  }

  // Update journey
  journey.currentStage = newStage;
  journey.lastFollowupDate = new Date();

  if (!journey.completedStages.includes(previousStage)) {
    journey.completedStages.push(previousStage);
  }

  // Calculate progress
  const stageOrder = ['kyc', 'qa', 'sample', 'rd_payment', 'invoice'];
  const currentIndex = stageOrder.indexOf(newStage);
  journey.progressPercentage = Math.round(((currentIndex + 1) / stageOrder.length) * 100);

  // Add to history
  journey.history.push({
    stage: newStage,
    action: `Moved from ${previousStage} to ${newStage}`,
    changedBy: req.user._id,
    notes,
  });

  await journey.save();

  // Create notification for all managers
  const managers = await require('../models/User').find({
    organizationId: req.user.organizationId,
    role: { $in: ['manager', 'admin'] },
  });

  for (const manager of managers) {
    await createNotification(
      {
        organizationId: req.user.organizationId,
        recipient: manager._id,
        title: `📊 Client Journey Updated: ${journey.clientName}`,
        message: `Stage: ${newStage.toUpperCase()}\nProgress: ${journey.progressPercentage}%\n\nNotes: ${notes || 'No additional notes'}`,
        type: 'escalation',
        priority: 'medium',
        channels: { inApp: true },
      },
      null
    );
  }

  sendSuccess(res, { journey }, `Journey moved to ${newStage}`);
}));

// Add follow-up task
router.post('/:id/followup', asyncHandler(async (req, res) => {
  const { followupDate, notes } = req.body;

  const journey = await ClientJourney.findOneAndUpdate(
    { _id: req.params.id, organizationId: req.user.organizationId },
    {
      nextFollowupDate: followupDate,
      internalNotes: notes,
      lastFollowupDate: new Date(),
    },
    { new: true }
  );

  if (!journey) return res.status(404).json({ error: 'Journey not found' });

  sendSuccess(res, { journey }, 'Follow-up scheduled');
}));

// Get clients by stage
router.get('/stage/:stage', asyncHandler(async (req, res) => {
  const journeys = await ClientJourney.find({
    organizationId: req.user.organizationId,
    currentStage: req.params.stage,
    isActive: true,
  }).sort('-createdAt');

  sendSuccess(res, { journeys, count: journeys.length });
}));

// Get overdue follow-ups
router.get('/followup/overdue', asyncHandler(async (req, res) => {
  const overdue = await ClientJourney.find({
    organizationId: req.user.organizationId,
    isActive: true,
    nextFollowupDate: { $lt: new Date() },
  }).sort('nextFollowupDate');

  sendSuccess(res, { journeys: overdue, count: overdue.length });
}));

module.exports = router;
