const { asyncHandler, sendSuccess, sendError } = require('../utils/helpers');
const service = require('../services/payrollGroup.service');

exports.list = asyncHandler(async (req, res) => {
  const groups = await service.list(req.user.organizationId);
  sendSuccess(res, { groups });
});

exports.create = asyncHandler(async (req, res) => {
  const { name, payroll_start_day: payrollStartDay, payroll_end_day: payrollEndDay, description } = req.body;
  if (!name) return sendError(res, 'name is required.', 422);
  const group = await service.create(req.user.organizationId, req.user._id, {
    name, payrollStartDay: payrollStartDay ?? 21, payrollEndDay: payrollEndDay ?? 20, description,
  });
  sendSuccess(res, { group }, 'Payroll group created', 201);
});

exports.update = asyncHandler(async (req, res) => {
  const { name, payroll_start_day: payrollStartDay, payroll_end_day: payrollEndDay, description } = req.body;
  const group = await service.update(req.user.organizationId, req.params.groupId, { name, payrollStartDay, payrollEndDay, description });
  sendSuccess(res, { group }, 'Payroll group updated');
});

exports.remove = asyncHandler(async (req, res) => {
  await service.remove(req.user.organizationId, req.params.groupId);
  sendSuccess(res, {}, 'Payroll group deleted');
});

exports.assign = asyncHandler(async (req, res) => {
  const { employee_ids: employeeIds, group_id: groupId } = req.body;
  if (!Array.isArray(employeeIds) || !employeeIds.length) return sendError(res, 'employee_ids must be a non-empty array.', 422);
  const modifiedCount = await service.assignEmployees(req.user.organizationId, { employeeIds, groupId: groupId || null });
  sendSuccess(res, { modified_count: modifiedCount }, `Assigned ${modifiedCount} employee(s).`);
});

exports.listAssignments = asyncHandler(async (req, res) => {
  const employees = await service.listAssignments(req.user.organizationId);
  sendSuccess(res, { employees });
});
