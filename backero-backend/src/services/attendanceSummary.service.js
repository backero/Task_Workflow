// The ONLY public, DTO-only integration point the Payroll module is
// allowed to use — ported from attendance/service.py#get_attendance_summary.
// Payroll deliberately never imports the Attendance model or any other
// attendance internals directly (mirrors the source's Phase 9 DoD: "payroll
// module has zero direct imports of attendance internals").
const Attendance = require('../models/Attendance');

// EARLY_LEAVE counts as present (matches attendanceReports.service.js's own
// presentDays bucket) — it was missing here before, which silently dropped
// early-leave days out of every total (presentDays+absentDays+halfDays+
// paidLeaveDays no longer summed to totalDays for any employee who had one).
const PRESENT_LIKE = ['PRESENT', 'LATE', 'EARLY_LEAVE'];
const ABSENT_LIKE = ['ABSENT', 'MISSING_PUNCH', 'INCOMPLETE'];

/**
 * @returns {Promise<{employeeId, periodStart, periodEnd, presentDays, absentDays, halfDays, holidayDays, weekOffDays, leaveDays, paidLeaveDays, totalDays}>}
 */
async function getAttendanceSummary(organizationId, employeeId, { periodStart, periodEnd }) {
  const rows = await Attendance.find({
    organizationId, employeeId, attendanceDate: { $gte: periodStart, $lte: periodEnd },
  });

  const presentDays = rows.filter((r) => PRESENT_LIKE.includes(r.status)).length;
  const absentDays = rows.filter((r) => ABSENT_LIKE.includes(r.status)).length;
  const halfDays = rows.filter((r) => r.status === 'HALF_DAY').length;
  const holidayDays = rows.filter((r) => r.status === 'HOLIDAY').length;
  const weekOffDays = rows.filter((r) => r.status === 'WEEK_OFF').length;
  const leaveDays = rows.filter((r) => r.status === 'ON_LEAVE').length;
  // Kept for existing callers (payroll.service.js's comments reference it) — the
  // combined figure of every unpaid-but-non-working-day category.
  const paidLeaveDays = holidayDays + weekOffDays + leaveDays;

  return {
    employeeId, periodStart, periodEnd, presentDays, absentDays, halfDays,
    holidayDays, weekOffDays, leaveDays, paidLeaveDays, totalDays: rows.length,
  };
}

module.exports = { getAttendanceSummary };
