const { asyncHandler, sendSuccess, sendError } = require('../utils/helpers');
const reports = require('../services/attendanceReports.service');

exports.muster = asyncHandler(async (req, res) => {
  const { month, department_id: departmentId } = req.query;
  if (!month) return sendError(res, 'month (YYYY-MM) is required.', 422);
  const report = await reports.getMusterReport(req.user.organizationId, { month, departmentId });
  sendSuccess(res, report);
});

exports.dailyPunch = asyncHandler(async (req, res) => {
  const { date_from: dateFrom, date_to: dateTo, department_id: departmentId } = req.query;
  if (!dateFrom || !dateTo) return sendError(res, 'date_from and date_to are required.', 422);
  const rows = await reports.getDailyPunchReport(req.user.organizationId, { dateFrom, dateTo, departmentId });
  sendSuccess(res, { rows });
});

exports.workingHours = asyncHandler(async (req, res) => {
  const { date_from: dateFrom, date_to: dateTo, department_id: departmentId } = req.query;
  if (!dateFrom || !dateTo) return sendError(res, 'date_from and date_to are required.', 422);
  const rows = await reports.getWorkingHoursReport(req.user.organizationId, { dateFrom, dateTo, departmentId });
  sendSuccess(res, { rows });
});

exports.leaveTaken = asyncHandler(async (req, res) => {
  const { date_from: dateFrom, date_to: dateTo, department_id: departmentId } = req.query;
  if (!dateFrom || !dateTo) return sendError(res, 'date_from and date_to are required.', 422);
  const rows = await reports.getLeaveTakenReport(req.user.organizationId, { dateFrom, dateTo, departmentId });
  sendSuccess(res, { rows });
});

exports.employeeMaster = asyncHandler(async (req, res) => {
  const { department_id: departmentId } = req.query;
  const rows = await reports.getEmployeeMasterReport(req.user.organizationId, { departmentId });
  sendSuccess(res, { rows });
});

exports.deviceEnrollment = asyncHandler(async (req, res) => {
  const { department_id: departmentId } = req.query;
  const rows = await reports.getDeviceEnrollmentReport(req.user.organizationId, { departmentId });
  sendSuccess(res, { rows });
});
