const { asyncHandler, sendSuccess, sendError } = require('../utils/helpers');
const service = require('../services/employeeSettlement.service');

exports.list = asyncHandler(async (req, res) => {
  const settlements = await service.list(req.user.organizationId);
  sendSuccess(res, { settlements });
});

exports.getById = asyncHandler(async (req, res) => {
  const settlement = await service.getOr404(req.user.organizationId, req.params.settlementId);
  sendSuccess(res, { settlement });
});

exports.create = asyncHandler(async (req, res) => {
  const {
    employee_id: employeeId, reason, last_working_day: lastWorkingDay,
    arrears_lines: arrearsLines, notes,
  } = req.body;
  if (!employeeId || !reason || !lastWorkingDay) {
    return sendError(res, 'employee_id, reason, and last_working_day are required.', 422);
  }
  const settlement = await service.create(req.user.organizationId, req.user._id, {
    employeeId, reason, lastWorkingDay: new Date(lastWorkingDay), arrearsLines, notes,
  });
  sendSuccess(res, { settlement }, 'Settlement created', 201);
});

exports.update = asyncHandler(async (req, res) => {
  const { last_working_day: lastWorkingDay, arrears_lines: arrearsLines, notes } = req.body;
  const settlement = await service.update(req.user.organizationId, req.params.settlementId, {
    lastWorkingDay, arrearsLines, notes,
  });
  sendSuccess(res, { settlement }, 'Settlement updated');
});

exports.finalize = asyncHandler(async (req, res) => {
  const settlement = await service.finalize(req.user.organizationId, req.user._id, req.params.settlementId);
  sendSuccess(res, { settlement }, 'Settlement finalized');
});

exports.markPaid = asyncHandler(async (req, res) => {
  const settlement = await service.markPaid(req.user.organizationId, req.user._id, req.params.settlementId);
  sendSuccess(res, { settlement }, 'Settlement marked as paid');
});

exports.remove = asyncHandler(async (req, res) => {
  await service.remove(req.user.organizationId, req.params.settlementId);
  sendSuccess(res, {}, 'Settlement deleted');
});
