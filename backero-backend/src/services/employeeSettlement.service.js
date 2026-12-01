const EmployeeSettlement = require('../models/EmployeeSettlement');
const Employee = require('../models/Employee');
const PayrollRecord = require('../models/PayrollRecord');
const { recordAuditEvent } = require('./attendanceAudit.service');

function fail(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function sumArrears(arrearsLines) {
  return round2((arrearsLines || []).reduce((sum, line) => sum + Number(line.amount || 0), 0));
}

/** Completed years of continuous service as of lastWorkingDay — whole years
 * only (partial years never count toward gratuity eligibility or amount,
 * per the Payment of Gratuity Act, 1972). */
function completedYearsOf(dateOfJoining, lastWorkingDay) {
  let years = lastWorkingDay.getUTCFullYear() - dateOfJoining.getUTCFullYear();
  const anniversaryPassed = (
    lastWorkingDay.getUTCMonth() > dateOfJoining.getUTCMonth()
    || (lastWorkingDay.getUTCMonth() === dateOfJoining.getUTCMonth() && lastWorkingDay.getUTCDate() >= dateOfJoining.getUTCDate())
  );
  if (!anniversaryPassed) years -= 1;
  return Math.max(0, years);
}

/** (Basic+DA) x 15/26 x completed years, only once 5+ years are completed —
 * the standard Payment of Gratuity Act, 1972 formula confirmed for this org.
 * Basic+DA is the employee's LAST DRAWN figure: the most recent payroll
 * record's basicEarnings+dearnessAllowance if one exists, else falls back
 * to the employee's configured basicMonthlySalary (DA assumed 0) for an
 * employee who was never run through a payroll cycle. */
async function computeGratuity(organizationId, employee, lastWorkingDay) {
  const completedYears = completedYearsOf(employee.dateOfJoining, lastWorkingDay);
  const eligible = completedYears >= 5;

  const lastRecord = await PayrollRecord.findOne({ organizationId, employeeId: employee._id }).sort({ createdAt: -1 });
  const basicPlusDa = lastRecord
    ? round2((lastRecord.basicEarnings || 0) + (lastRecord.dearnessAllowance || 0))
    : round2(employee.basicMonthlySalary || 0);

  const amount = eligible ? round2(basicPlusDa * (15 / 26) * completedYears) : 0;
  return { eligible, completedYears, basicPlusDa, amount };
}

async function list(organizationId) {
  return EmployeeSettlement.find({ organizationId }).populate('employeeId', 'employeeCode fullName').sort({ createdAt: -1 });
}

async function getOr404(organizationId, settlementId) {
  const settlement = await EmployeeSettlement.findOne({ _id: settlementId, organizationId }).populate('employeeId', 'employeeCode fullName dateOfJoining');
  if (!settlement) throw fail(404, 'Settlement not found.');
  return settlement;
}

async function create(organizationId, actorUserId, { employeeId, reason, lastWorkingDay, arrearsLines, notes }) {
  const employee = await Employee.findOne({ _id: employeeId, organizationId, deletedAt: null });
  if (!employee) throw fail(404, 'Employee not found.');

  const existingDraft = await EmployeeSettlement.findOne({ organizationId, employeeId, status: { $ne: 'PAID' } });
  if (existingDraft) throw fail(409, 'This employee already has an open settlement — finalize/pay it, or edit it directly, instead of creating another.');

  const gratuity = await computeGratuity(organizationId, employee, lastWorkingDay);
  const arrearsTotal = sumArrears(arrearsLines);

  const settlement = await EmployeeSettlement.create({
    organizationId,
    employeeId,
    reason,
    lastWorkingDay,
    gratuityEligible: gratuity.eligible,
    gratuityCompletedYears: gratuity.completedYears,
    gratuityBasicPlusDa: gratuity.basicPlusDa,
    gratuityAmount: gratuity.amount,
    arrearsLines: arrearsLines || [],
    arrearsTotal,
    netPayable: round2(gratuity.amount + arrearsTotal),
    notes: notes || null,
    createdBy: actorUserId,
  });

  await recordAuditEvent({
    organizationId, actorUserId, action: 'employee_settlement.create', entityType: 'EmployeeSettlement', entityId: settlement._id,
    newValue: { employeeId, reason, lastWorkingDay, gratuityAmount: gratuity.amount, arrearsTotal },
  });
  return settlement;
}

async function update(organizationId, settlementId, { lastWorkingDay, arrearsLines, notes }) {
  const settlement = await EmployeeSettlement.findOne({ _id: settlementId, organizationId });
  if (!settlement) throw fail(404, 'Settlement not found.');
  if (settlement.status !== 'DRAFT') throw fail(409, 'Only a draft settlement can be edited.');

  if (lastWorkingDay) {
    const employee = await Employee.findOne({ _id: settlement.employeeId, organizationId });
    const gratuity = await computeGratuity(organizationId, employee, new Date(lastWorkingDay));
    settlement.lastWorkingDay = lastWorkingDay;
    settlement.gratuityEligible = gratuity.eligible;
    settlement.gratuityCompletedYears = gratuity.completedYears;
    settlement.gratuityBasicPlusDa = gratuity.basicPlusDa;
    settlement.gratuityAmount = gratuity.amount;
  }
  if (arrearsLines !== undefined) {
    settlement.arrearsLines = arrearsLines;
    settlement.arrearsTotal = sumArrears(arrearsLines);
  }
  if (notes !== undefined) settlement.notes = notes || null;
  settlement.netPayable = round2(settlement.gratuityAmount + settlement.arrearsTotal);

  await settlement.save();
  return settlement;
}

async function finalize(organizationId, actorUserId, settlementId) {
  const settlement = await EmployeeSettlement.findOne({ _id: settlementId, organizationId });
  if (!settlement) throw fail(404, 'Settlement not found.');
  if (settlement.status !== 'DRAFT') throw fail(409, 'Only a draft settlement can be finalized.');

  settlement.status = 'FINALIZED';
  settlement.finalizedBy = actorUserId;
  settlement.finalizedAt = new Date();
  await settlement.save();

  await recordAuditEvent({
    organizationId, actorUserId, action: 'employee_settlement.finalize', entityType: 'EmployeeSettlement', entityId: settlement._id,
    newValue: { netPayable: settlement.netPayable },
  });
  return settlement;
}

async function markPaid(organizationId, actorUserId, settlementId) {
  const settlement = await EmployeeSettlement.findOne({ _id: settlementId, organizationId });
  if (!settlement) throw fail(404, 'Settlement not found.');
  if (settlement.status !== 'FINALIZED') throw fail(409, 'Only a finalized settlement can be marked paid.');

  settlement.status = 'PAID';
  settlement.paidBy = actorUserId;
  settlement.paidAt = new Date();
  await settlement.save();

  await recordAuditEvent({
    organizationId, actorUserId, action: 'employee_settlement.paid', entityType: 'EmployeeSettlement', entityId: settlement._id,
    newValue: { netPayable: settlement.netPayable },
  });
  return settlement;
}

async function remove(organizationId, settlementId) {
  const settlement = await EmployeeSettlement.findOne({ _id: settlementId, organizationId });
  if (!settlement) throw fail(404, 'Settlement not found.');
  if (settlement.status !== 'DRAFT') throw fail(409, 'Only a draft settlement can be deleted.');
  await settlement.deleteOne();
}

module.exports = { computeGratuity, list, getOr404, create, update, finalize, markPaid, remove };
