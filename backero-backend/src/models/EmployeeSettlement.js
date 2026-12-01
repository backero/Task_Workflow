// EmployeeSettlement — full & final settlement record created when an
// employee exits (resignation/termination/retirement). Gratuity is
// auto-computed (Payment of Gratuity Act, 1972: (Basic+DA) x 15/26 x
// completed years, only payable at 5+ years continuous service — confirmed
// standard for this org). Arrears are free-form admin-entered lines (dues
// owed to the employee as positive amounts, recoveries like an outstanding
// loan balance as negative amounts) since what's owed varies case by case,
// unlike gratuity's fixed statutory formula.
const mongoose = require('mongoose');

const arrearsLineSchema = new mongoose.Schema({
  description: { type: String, required: true, trim: true },
  amount: { type: Number, required: true },
}, { _id: false });

const employeeSettlementSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
  reason: { type: String, enum: ['RESIGNATION', 'TERMINATION', 'RETIREMENT'], required: true },
  lastWorkingDay: { type: Date, required: true },

  gratuityEligible: { type: Boolean, default: false },
  gratuityCompletedYears: { type: Number, default: 0 },
  gratuityBasicPlusDa: { type: Number, default: 0 },
  gratuityAmount: { type: Number, default: 0 },

  arrearsLines: { type: [arrearsLineSchema], default: [] },
  arrearsTotal: { type: Number, default: 0 },

  netPayable: { type: Number, default: 0 },
  notes: { type: String, default: null },

  status: { type: String, enum: ['DRAFT', 'FINALIZED', 'PAID'], default: 'DRAFT' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  finalizedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  finalizedAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  paidAt: { type: Date, default: null },
}, { timestamps: true });

employeeSettlementSchema.index({ organizationId: 1, employeeId: 1 });

module.exports = mongoose.model('EmployeeSettlement', employeeSettlementSchema);
