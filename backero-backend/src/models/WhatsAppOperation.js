const mongoose = require('mongoose');

// Persist the confirmation gate for WhatsApp-initiated admin actions. This
// survives server restarts and prevents an inbound message changing workflow
// data before the administrator explicitly confirms it.
const schema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  senderPhone: { type: String, required: true, index: true },
  sourceMessageId: { type: String, required: true, unique: true },
  confirmationCode: { type: String, required: true, unique: true, index: true },
  action: { type: String, enum: ['create_task'], required: true },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['pending', 'confirmed', 'cancelled', 'expired'], default: 'pending', index: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  completedAt: { type: Date, default: null },
  resultId: { type: mongoose.Schema.Types.ObjectId, default: null },
}, { timestamps: true });

module.exports = mongoose.model('WhatsAppOperation', schema);
