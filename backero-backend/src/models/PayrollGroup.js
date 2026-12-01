// PayrollGroup — a named employee grouping with its own payroll-cycle
// boundaries (e.g. "Monthly Staff" on the org default 21st-20th cycle vs.
// "Field Contractors" paid 1st-31st). Doesn't replace PayrollPeriod (an
// admin still creates/finalizes periods with explicit dates) — a group's
// payrollStartDay/payrollEndDay only feeds the attendance-correction
// request-cycle-limit check (same spot AttendancePolicy's org-wide default
// already governs, see attendanceBoard.controller.js#requestCorrection),
// and generateRecords can optionally filter to one group at a time so an
// org with genuinely staggered cycles can run each group's period
// generation separately against a period dated for that group.
const mongoose = require('mongoose');

const payrollGroupSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  name: { type: String, required: true, trim: true },
  payrollStartDay: { type: Number, min: 1, max: 28, default: 21 },
  payrollEndDay: { type: Number, min: 1, max: 31, default: 20 },
  description: { type: String, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

payrollGroupSchema.index({ organizationId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('PayrollGroup', payrollGroupSchema);
