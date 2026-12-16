const mongoose = require('mongoose');

const leadSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },

  // Lead Info
  name: { type: String, required: true, index: true },
  email: String,
  phone: { type: String, index: true },
  whatsappPhone: String,
  company: String,

  // Lead Details
  source: { type: String, enum: ['website', 'whatsapp', 'email', 'referral', 'direct', 'other'], default: 'website' },
  productInterest: [String], // ['samples', 'bulk_order', 'custom_manufacturing']
  budget: Number,
  timeline: String, // 'immediate', '1-3 months', '3-6 months', 'planning'

  // Lead Stage
  stage: {
    type: String,
    enum: ['new', 'contacted', 'interested', 'negotiating', 'qualified', 'lost', 'converted'],
    default: 'new',
    index: true,
  },

  // Stage Timeline
  stageHistory: [{
    stage: String,
    enteredAt: { type: Date, default: Date.now },
    exitedAt: Date,
    notes: String,
  }],

  // Status
  status: { type: String, enum: ['active', 'inactive', 'closed'], default: 'active', index: true },
  daysInCurrentStage: Number,

  // Follow-up Tracking
  lastContactDate: Date,
  nextFollowupDate: Date,
  followupCount: { type: Number, default: 0 },
  lastFollowupMethod: { type: String, enum: ['whatsapp', 'email', 'call', 'in_person'] },

  // Assignment
  assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

  // Notes
  internalNotes: String,
  clientFeedback: String,

  // Conversion Info
  convertedToClientJourneyId: { type: mongoose.Schema.Types.ObjectId, ref: 'ClientJourney' },
  conversionDate: Date,
  conversionValue: Number,

  // Timestamps
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// Indexes
leadSchema.index({ organizationId: 1, stage: 1, status: 1 });
leadSchema.index({ organizationId: 1, assignedTo: 1, stage: 1 });
leadSchema.index({ organizationId: 1, lastContactDate: 1 });
leadSchema.index({ organizationId: 1, createdAt: -1 });

module.exports = mongoose.model('Lead', leadSchema);
