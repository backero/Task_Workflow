const mongoose = require('mongoose');

const whatsAppMessageSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  clientJourneyId: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientJourney', index: true },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },

  // Message Details
  messageId: { type: String, unique: true, sparse: true }, // WhatsApp message ID
  clientPhone: { type: String, required: true, index: true },
  clientName: String,

  // Message Content
  type: { type: String, enum: ['incoming', 'outgoing'], required: true, index: true },
  messageType: { type: String, enum: ['text', 'image', 'document', 'audio', 'video'], default: 'text' },
  content: String,
  mediaUrl: String,
  mediaType: String,

  // Message Status (for outgoing)
  status: {
    type: String,
    enum: ['pending', 'sent', 'delivered', 'read', 'failed'],
    default: 'pending',
    index: true
  },
  sentAt: Date,
  deliveredAt: Date,
  readAt: Date,

  // Conversation Context
  conversationId: { type: String, index: true },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'WhatsAppMessage' },
  tags: [String], // 'kyc_query', 'sample_feedback', 'payment_confirmation', etc.

  // Linked Stage
  linkedStage: { type: String, enum: ['kyc', 'qa', 'sample', 'rd_payment', 'invoice', 'general'] },

  // AI Processing
  sentiment: { type: String, enum: ['positive', 'neutral', 'negative'] },
  keywords: [String],
  aiSummary: String,
  requiresAction: { type: Boolean, default: false },
  actionRequired: String, // description of needed action

  // Metadata
  senderRole: { type: String, enum: ['client', 'admin', 'manager', 'system'] },
  sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // For outgoing messages

  // Automatic routing
  autoAssignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },

  // Timestamps
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// Indexes
whatsAppMessageSchema.index({ organizationId: 1, clientPhone: 1, createdAt: -1 });
whatsAppMessageSchema.index({ organizationId: 1, clientJourneyId: 1, createdAt: -1 });
whatsAppMessageSchema.index({ organizationId: 1, type: 1, status: 1 });

module.exports = mongoose.model('WhatsAppMessage', whatsAppMessageSchema);
