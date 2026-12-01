const PayrollGroup = require('../models/PayrollGroup');
const Employee = require('../models/Employee');

function fail(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

async function list(organizationId) {
  return PayrollGroup.find({ organizationId }).sort({ name: 1 });
}

async function create(organizationId, actorUserId, { name, payrollStartDay, payrollEndDay, description }) {
  try {
    return await PayrollGroup.create({
      organizationId, name, payrollStartDay, payrollEndDay, description: description || null, createdBy: actorUserId,
    });
  } catch (err) {
    if (err.code === 11000) throw fail(409, `A payroll group named '${name}' already exists.`);
    throw err;
  }
}

async function update(organizationId, groupId, updates) {
  const group = await PayrollGroup.findOne({ _id: groupId, organizationId });
  if (!group) throw fail(404, 'Payroll group not found.');
  if (updates.name !== undefined) group.name = updates.name;
  if (updates.payrollStartDay !== undefined) group.payrollStartDay = updates.payrollStartDay;
  if (updates.payrollEndDay !== undefined) group.payrollEndDay = updates.payrollEndDay;
  if (updates.description !== undefined) group.description = updates.description || null;
  await group.save();
  return group;
}

async function remove(organizationId, groupId) {
  const group = await PayrollGroup.findOne({ _id: groupId, organizationId });
  if (!group) throw fail(404, 'Payroll group not found.');
  const assignedCount = await Employee.countDocuments({ organizationId, payrollGroupId: groupId, deletedAt: null });
  if (assignedCount > 0) {
    throw fail(409, `${assignedCount} employee(s) are still assigned to this group — reassign them before deleting it.`);
  }
  await group.deleteOne();
}

/** Bulk assign/unassign — pass groupId: null to unassign back to the
 * org-wide default. */
async function assignEmployees(organizationId, { employeeIds, groupId }) {
  if (groupId) {
    const group = await PayrollGroup.findOne({ _id: groupId, organizationId });
    if (!group) throw fail(404, 'Payroll group not found.');
  }
  const result = await Employee.updateMany(
    { _id: { $in: employeeIds }, organizationId, deletedAt: null },
    { $set: { payrollGroupId: groupId || null } },
  );
  return result.modifiedCount || 0;
}

async function listAssignments(organizationId) {
  return Employee.find({ organizationId, deletedAt: null })
    .select('employeeCode fullName payrollGroupId')
    .populate('payrollGroupId', 'name');
}

module.exports = { list, create, update, remove, assignEmployees, listAssignments };
