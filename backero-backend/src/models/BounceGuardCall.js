// Call records pushed by the Bounce Guard service (missed/answered call tracking
// with SLA escalation and round-robin callback assignment). One row per call_sid,
// re-pushed and upserted whenever the call's state changes (status, callback,
// escalation level) — see /opt/bounce-guard on the droplet for the source system.
const mongoose = require('mongoose');

const bounceGuardCallSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  callSid: { type: String, required: true },
  provider: { type: String, default: null },
  caller: { type: String, required: true },
  calledNumber: { type: String, default: null },
  lineLabel: { type: String, default: null },
  startedAt: { type: Date, required: true },
  durationSec: { type: Number, default: 0 },
  status: { type: String, required: true },
  answeredBy: { type: String, default: null },
  recordingUrl: { type: String, default: null },
  ivrDigits: { type: String, default: null },
  assignedTo: { type: String, default: null },
  callbackStatus: { type: String, default: 'none' },
  callbackAt: { type: Date, default: null },
  callbackBy: { type: String, default: null },
  callbackNote: { type: String, default: null },
  escalationLevel: { type: Number, default: 0 },
  sourceCreatedAt: { type: Date, default: null },
}, { timestamps: true });

bounceGuardCallSchema.index({ organizationId: 1, callSid: 1 }, { unique: true });
bounceGuardCallSchema.index({ organizationId: 1, callbackStatus: 1 });
bounceGuardCallSchema.index({ organizationId: 1, startedAt: -1 });

module.exports = mongoose.model('BounceGuardCall', bounceGuardCallSchema);
