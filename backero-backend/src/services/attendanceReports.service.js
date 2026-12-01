// Standalone exportable reports — closing the "Reports" gap against the
// Attendo/Petpooja system (Muster/Daily Punch/Working Hours/Leave Taken are
// its most-used report types; Shift-wise and Branch-wise aren't replicated
// here since this backend has no multi-branch concept and only one
// org-wide+per-employee shift config, not distinct named shifts to group
// by). Every report is read-only — no derivation/writes happen here, all
// of them read already-computed Attendance rows.
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const LeaveType = require('../models/LeaveType');

// Single-letter/short codes a Muster report conventionally uses — distinct
// from the full AttendanceStatus strings so the grid stays readable at a
// glance across a whole month.
const MUSTER_CODE = {
  PRESENT: 'P', ABSENT: 'A', LATE: 'P', EARLY_LEAVE: 'P', HALF_DAY: 'HD',
  ON_LEAVE: 'L', HOLIDAY: 'H', WEEK_OFF: 'WO', MISSING_PUNCH: 'MP', INCOMPLETE: 'IN',
};

function parseDateOnly(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

async function listEmployees(organizationId, departmentId) {
  const q = { organizationId, deletedAt: null };
  if (departmentId) q.departmentId = departmentId;
  return Employee.find(q).populate('departmentId', 'name').sort({ fullName: 1 });
}

/** One row per employee, one column per day-of-month, each cell a short
 * status code — the classic HR "muster roll" layout, same shape the
 * existing attendanceImport.service.js already parses on the way in. */
async function getMusterReport(organizationId, { month, departmentId }) {
  // month: "YYYY-MM"
  const [year, mon] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const rangeStart = new Date(Date.UTC(year, mon - 1, 1));
  const rangeEnd = new Date(Date.UTC(year, mon, 1));

  const employees = await listEmployees(organizationId, departmentId);
  const rows = await Attendance.find({
    organizationId, employeeId: { $in: employees.map((e) => e._id) },
    attendanceDate: { $gte: rangeStart, $lt: rangeEnd },
  });
  const byEmployee = new Map();
  for (const row of rows) {
    const key = String(row.employeeId);
    if (!byEmployee.has(key)) byEmployee.set(key, new Map());
    byEmployee.get(key).set(row.attendanceDate.getUTCDate(), row.status);
  }

  return {
    days: Array.from({ length: daysInMonth }, (_, i) => i + 1),
    employees: employees.map((e) => {
      const byDay = byEmployee.get(String(e._id)) || new Map();
      const days = {};
      for (let d = 1; d <= daysInMonth; d += 1) {
        const status = byDay.get(d);
        days[d] = status ? (MUSTER_CODE[status] || status) : '-';
      }
      return { employeeId: e._id, employeeCode: e.employeeCode, fullName: e.fullName, departmentName: e.departmentId?.name || null, days };
    }),
  };
}

/** Flat check-in/check-out list, one row per employee per day in range —
 * the report an admin actually downloads to hand off to an auditor. */
async function getDailyPunchReport(organizationId, { dateFrom, dateTo, departmentId }) {
  const start = parseDateOnly(dateFrom);
  const end = new Date(parseDateOnly(dateTo).getTime() + 24 * 60 * 60 * 1000);

  const employees = await listEmployees(organizationId, departmentId);
  const empById = new Map(employees.map((e) => [String(e._id), e]));
  const rows = await Attendance.find({
    organizationId, employeeId: { $in: employees.map((e) => e._id) },
    attendanceDate: { $gte: start, $lt: end },
  }).sort({ attendanceDate: 1 });

  return rows.map((row) => {
    const employee = empById.get(String(row.employeeId));
    return {
      employeeCode: employee?.employeeCode || '—',
      fullName: employee?.fullName || '—',
      departmentName: employee?.departmentId?.name || null,
      date: row.attendanceDate,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      status: row.status,
    };
  });
}

/** Per-employee totals over the range — worked hours and LOP-equivalent
 * days (absent + half-day*0.5), the same LOP math payroll.service.js uses. */
async function getWorkingHoursReport(organizationId, { dateFrom, dateTo, departmentId }) {
  const start = parseDateOnly(dateFrom);
  const end = new Date(parseDateOnly(dateTo).getTime() + 24 * 60 * 60 * 1000);

  const employees = await listEmployees(organizationId, departmentId);
  const rows = await Attendance.find({
    organizationId, employeeId: { $in: employees.map((e) => e._id) },
    attendanceDate: { $gte: start, $lt: end },
  });
  const byEmployee = new Map();
  for (const row of rows) {
    const key = String(row.employeeId);
    if (!byEmployee.has(key)) byEmployee.set(key, { workedHours: 0, presentDays: 0, absentDays: 0, halfDays: 0, lateDays: 0 });
    const agg = byEmployee.get(key);
    agg.workedHours += row.workedHours || 0;
    if (['PRESENT', 'LATE', 'EARLY_LEAVE'].includes(row.status)) agg.presentDays += 1;
    if (row.status === 'ABSENT' || row.status === 'MISSING_PUNCH') agg.absentDays += 1;
    if (row.status === 'HALF_DAY') agg.halfDays += 1;
    if (row.status === 'LATE') agg.lateDays += 1;
  }

  return employees.map((e) => {
    const agg = byEmployee.get(String(e._id)) || { workedHours: 0, presentDays: 0, absentDays: 0, halfDays: 0, lateDays: 0 };
    return {
      employeeCode: e.employeeCode, fullName: e.fullName, departmentName: e.departmentId?.name || null,
      workedHours: Math.round(agg.workedHours * 100) / 100,
      presentDays: agg.presentDays, absentDays: agg.absentDays, halfDays: agg.halfDays, lateDays: agg.lateDays,
      lopDays: agg.absentDays + agg.halfDays * 0.5,
    };
  });
}

/** One row per approved leave request overlapping the range (not per leave
 * day — workingDays already carries the deducted total). */
async function getLeaveTakenReport(organizationId, { dateFrom, dateTo, departmentId }) {
  const start = parseDateOnly(dateFrom);
  const end = parseDateOnly(dateTo);

  const employees = await listEmployees(organizationId, departmentId);
  const empById = new Map(employees.map((e) => [String(e._id), e]));
  const leaveTypes = await LeaveType.find({ organizationId });
  const typeById = new Map(leaveTypes.map((t) => [String(t._id), t]));

  const requests = await LeaveRequest.find({
    organizationId, status: 'APPROVED', employeeId: { $in: employees.map((e) => e._id) },
    startDate: { $lte: end }, endDate: { $gte: start },
  }).sort({ startDate: 1 });

  return requests.map((req) => {
    const employee = empById.get(String(req.employeeId));
    const leaveType = typeById.get(String(req.leaveTypeId));
    return {
      employeeCode: employee?.employeeCode || '—',
      fullName: employee?.fullName || '—',
      departmentName: employee?.departmentId?.name || null,
      leaveType: leaveType?.name || '—',
      startDate: req.startDate,
      endDate: req.endDate,
      workingDays: req.workingDays,
    };
  });
}

/** Employee master for device preparation and HR audits. This deliberately
 * excludes salary, PAN and bank fields; those belong only in payroll exports. */
async function getEmployeeMasterReport(organizationId, { departmentId }) {
  const employees = await Employee.find({ organizationId, deletedAt: null, ...(departmentId ? { departmentId } : {}) })
    .populate('departmentId', 'name')
    .populate('designationId', 'title')
    .sort({ fullName: 1 });
  return employees.map((employee) => ({
    employeeCode: employee.employeeCode,
    fullName: employee.fullName,
    phone: employee.phone || '',
    departmentName: employee.departmentId?.name || '',
    designationName: employee.designationId?.title || '',
    category: employee.category,
    employmentType: employee.employmentType,
    dateOfJoining: employee.dateOfJoining,
    biometricDeviceId: employee.biometricDeviceId || '',
    shiftStartTime: employee.shiftStartTime || '',
    shiftEndTime: employee.shiftEndTime || '',
  }));
}

/** Device-enrollment worksheet. It tells the installer exactly which PIN to
 * create on the terminal. An explicit biometric PIN wins; otherwise the
 * stable employee code is the suggested device PIN and must be enrolled. */
async function getDeviceEnrollmentReport(organizationId, { departmentId }) {
  const employees = await listEmployees(organizationId, departmentId);
  return employees.map((employee) => {
    const explicitPin = String(employee.biometricDeviceId || '').trim();
    return {
      employeeCode: employee.employeeCode,
      fullName: employee.fullName,
      departmentName: employee.departmentId?.name || '',
      devicePin: explicitPin || employee.employeeCode,
      pinSource: explicitPin ? 'Configured biometric PIN' : 'Employee code fallback',
      setupStatus: explicitPin ? 'READY TO ENROLL' : 'SET BIOMETRIC PIN',
      cardNumber: '',
      fingerprintEnrolled: 'To confirm on device',
      faceEnrolled: 'Optional - to confirm on device',
    };
  });
}

module.exports = {
  getMusterReport, getDailyPunchReport, getWorkingHoursReport, getLeaveTakenReport,
  getEmployeeMasterReport, getDeviceEnrollmentReport,
};
