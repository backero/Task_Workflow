const router = require('express').Router();
const WhatsAppMessage = require('../models/WhatsAppMessage');
const ClientJourney = require('../models/ClientJourney');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { asyncHandler, sendSuccess } = require('../utils/helpers');
const { createNotification } = require('../services/notification.service');
const whatsappCloud = require('../services/whatsappCloud.service');
const logger = require('../utils/logger');

// Webhook - receive incoming messages from WhatsApp
router.post('/webhook', asyncHandler(async (req, res) => {
  const { entry } = req.body;

  if (!entry || entry.length === 0) {
    return res.status(200).json({ success: true });
  }

  for (const e of entry) {
    const changes = e.changes?.[0]?.value;
    if (!changes || !changes.messages) continue;

    for (const message of changes.messages) {
      try {
        const clientPhone = message.from;
        const messageId = message.id;
        const messageText = message.text?.body || '';
        const timestamp = message.timestamp;

        // Find or create WhatsApp message record
        const whatsappMsg = await WhatsAppMessage.findOneAndUpdate(
          { messageId },
          {
            messageId,
            clientPhone,
            type: 'incoming',
            content: messageText,
            messageType: message.type || 'text',
            status: 'delivered',
            sentAt: new Date(timestamp * 1000),
            createdAt: new Date(timestamp * 1000),
          },
          { upsert: true, new: true }
        );

        // Find associated client journey
        const clientJourney = await ClientJourney.findOne({ clientPhone });
        if (clientJourney) {
          whatsappMsg.clientJourneyId = clientJourney._id;
          whatsappMsg.clientId = clientJourney.clientId;
          whatsappMsg.clientName = clientJourney.clientName;

          // Link to current stage
          whatsappMsg.linkedStage = clientJourney.currentStage;

          // Auto-assign based on stage
          if (messageText.toLowerCase().includes('payment') || messageText.toLowerCase().includes('invoice')) {
            whatsappMsg.tags = ['payment_related'];
            whatsappMsg.priority = 'high';
          } else if (messageText.toLowerCase().includes('sample')) {
            whatsappMsg.tags = ['sample_feedback'];
            whatsappMsg.priority = 'medium';
          } else if (messageText.toLowerCase().includes('kyc') || messageText.toLowerCase().includes('verify')) {
            whatsappMsg.tags = ['kyc_query'];
            whatsappMsg.priority = 'high';
          }

          await whatsappMsg.save();

          // Get organization from journey
          const org = clientJourney.organizationId;

          // Create notification for all managers
          const managers = await require('../models/User').find({
            organizationId: org,
            role: { $in: ['manager', 'admin'] },
          });

          for (const manager of managers) {
            await createNotification(
              {
                organizationId: org,
                recipient: manager._id,
                title: `💬 WhatsApp from ${clientJourney.clientName}`,
                message: `Message: "${messageText.substring(0, 100)}${messageText.length > 100 ? '...' : ''}"\n\nStage: ${clientJourney.currentStage}\nPriority: ${whatsappMsg.priority}\n\nTap to reply`,
                type: 'escalation',
                priority: whatsappMsg.priority === 'urgent' || whatsappMsg.priority === 'high' ? 'high' : 'medium',
                channels: { inApp: true },
                metadata: {
                  whatsappMessageId: whatsappMsg._id,
                  clientPhone,
                  clientName: clientJourney.clientName,
                },
              },
              null
            );
          }

          logger.info(`[WhatsApp] Received message from ${clientPhone} (${clientJourney.clientName})`);
        }
      } catch (error) {
        logger.error(`[WhatsApp] Error processing message: ${error.message}`);
      }
    }
  }

  res.status(200).json({ success: true });
}));

// Get conversation with client
router.get('/conversation/:clientPhone', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { clientPhone } = req.params;
  const { limit = 50, page = 1 } = req.query;
  const skip = (page - 1) * limit;

  const messages = await WhatsAppMessage.find({
    organizationId: req.user.organizationId,
    clientPhone,
  })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(parseInt(limit));

  const total = await WhatsAppMessage.countDocuments({
    organizationId: req.user.organizationId,
    clientPhone,
  });

  sendSuccess(res, {
    messages: messages.reverse(), // Reverse to show chronological order
    total,
    page: parseInt(page),
    limit: parseInt(limit),
  });
}));

// Send WhatsApp message to client
router.post('/send', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const { clientPhone, message, clientJourneyId } = req.body;

  if (!clientPhone || !message) {
    return res.status(400).json({ error: 'clientPhone and message are required' });
  }

  // Create message record
  const whatsappMsg = await WhatsAppMessage.create({
    organizationId: req.user.organizationId,
    clientJourneyId,
    clientPhone,
    type: 'outgoing',
    content: message,
    status: 'pending',
    sentBy: req.user._id,
    createdAt: new Date(),
  });

  // Send via WhatsApp
  const sent = await whatsappCloud.sendText(clientPhone, message);

  if (sent) {
    whatsappMsg.status = 'sent';
    whatsappMsg.sentAt = new Date();
    await whatsappMsg.save();

    // Update journey's last follow-up
    if (clientJourneyId) {
      await ClientJourney.findByIdAndUpdate(clientJourneyId, {
        lastFollowupDate: new Date(),
      });
    }

    logger.info(`[WhatsApp] Sent message to ${clientPhone}`);
    sendSuccess(res, { message: whatsappMsg }, 'Message sent successfully');
  } else {
    whatsappMsg.status = 'failed';
    await whatsappMsg.save();
    res.status(400).json({ error: 'Failed to send message', message: whatsappMsg });
  }
}));

// Get unread messages count
router.get('/unread/count', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const count = await WhatsAppMessage.countDocuments({
    organizationId: req.user.organizationId,
    type: 'incoming',
    status: 'delivered', // Not yet read by admin
  });

  sendSuccess(res, { unreadCount: count });
}));

// Mark message as read
router.patch('/:id/read', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const message = await WhatsAppMessage.findOneAndUpdate(
    { _id: req.params.id, organizationId: req.user.organizationId },
    { status: 'read', readAt: new Date() },
    { new: true }
  );

  if (!message) return res.status(404).json({ error: 'Message not found' });
  sendSuccess(res, { message });
}));

// Get messages by client journey
router.get('/journey/:journeyId', authenticate, orgIsolation, asyncHandler(async (req, res) => {
  const messages = await WhatsAppMessage.find({
    organizationId: req.user.organizationId,
    clientJourneyId: req.params.journeyId,
  }).sort({ createdAt: -1 });

  sendSuccess(res, { messages, count: messages.length });
}));

module.exports = router;
