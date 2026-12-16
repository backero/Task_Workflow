const mongoose = require('mongoose');

const clientJourneySchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Client' },
  clientName: { type: String, required: true },
  clientEmail: String,
  clientPhone: String,

  // Journey Stages
  stages: {
    kyc: {
      status: { type: String, enum: ['pending', 'approved', 'rejected', 'pending_docs'], default: 'pending' },
      startedAt: Date,
      completedAt: Date,
      notes: String,
    },
    qa: {
      status: { type: String, enum: ['pending', 'in_progress', 'completed', 'skipped'], default: 'pending' },
      startedAt: Date,
      completedAt: Date,
      questions: [{ question: String, answer: String, askedAt: Date, answeredAt: Date }],
      notes: String,
    },
    sample: {
      status: { type: String, enum: ['pending', 'approved', 'rejected', 'sent', 'received'], default: 'pending' },
      startedAt: Date,
      completedAt: Date,
      sampleId: String,
      feedback: String,
      notes: String,
    },
    rd_payment: {
      status: { type: String, enum: ['pending', 'invoice_sent', 'paid', 'partial_paid', 'skipped'], default: 'pending' },
      startedAt: Date,
      completedAt: Date,
      amount: Number,
      invoiceNumber: String,
      paidAmount: Number,
      paymentDate: Date,
      notes: String,
    },
    invoice: {
      status: { type: String, enum: ['pending', 'sent', 'approved', 'paid', 'partial_paid'], default: 'pending' },
      startedAt: Date,
      completedAt: Date,
      invoiceNumber: String,
      amount: Number,
      dueDate: Date,
      paidAmount: Number,
      paymentDate: Date,
      notes: String,
    },
  },

  // Current Stage
  currentStage: {
    type: String,
    enum: ['kyc', 'qa', 'sample', 'rd_payment', 'invoice', 'completed', 'cancelled'],
    default: 'kyc',
    index: true,
  },

  // Progress Tracking
  completedStages: [String],
  progressPercentage: { type: Number, default: 0 },

  // Timestamps
  startedAt: { type: Date, default: Date.now },
  expectedCompletionDate: Date,
  actualCompletionDate: Date,

  // Follow-up Tracking
  lastFollowupDate: Date,
  nextFollowupDate: Date,
  daysInCurrentStage: Number,

  // Notes & History
  internalNotes: String,
  history: [{
    stage: String,
    action: String,
    changedAt: { type: Date, default: Date.now },
    changedBy: mongoose.Schema.Types.ObjectId,
    notes: String,
  }],

  // Status
  isActive: { type: Boolean, default: true },
  cancelledAt: Date,
  cancelledReason: String,

  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// Indexes for fast queries
clientJourneySchema.index({ organizationId: 1, currentStage: 1 });
clientJourneySchema.index({ organizationId: 1, clientId: 1 });
clientJourneySchema.index({ organizationId: 1, lastFollowupDate: 1 });
clientJourneySchema.index({ organizationId: 1, nextFollowupDate: 1 });

module.exports = mongoose.model('ClientJourney', clientJourneySchema);
