const mongoose = require('mongoose');

const CallRecordSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  provider: { type: String, enum: ['exotel', 'myoperator', 'manual'], required: true, index: true },
  providerCallId: { type: String, required: true },
  direction: { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },
  from: { type: String, required: true },
  to: { type: String, required: true },
  businessNumber: String,
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', index: true },
  durationSeconds: { type: Number, default: 0 },
  startedAt: Date,
  endedAt: Date,
  status: { type: String, enum: ['received', 'recording_pending', 'processing', 'ready', 'not_recorded', 'failed'], default: 'received', index: true },
  consentAnnounced: { type: Boolean, default: false },
  recording: {
    providerUrl: { type: String, select: false },
    storageUrl: String,
    publicId: String,
    mimeType: String,
    fileName: String,
  },
  transcript: String,
  summary: String,
  extracted: mongoose.Schema.Types.Mixed,
  processingError: String,
  providerPayload: mongoose.Schema.Types.Mixed,
}, { timestamps: true });

CallRecordSchema.index({ organizationId: 1, provider: 1, providerCallId: 1 }, { unique: true });
CallRecordSchema.index({ organizationId: 1, startedAt: -1 });

module.exports = mongoose.model('CallRecord', CallRecordSchema);
