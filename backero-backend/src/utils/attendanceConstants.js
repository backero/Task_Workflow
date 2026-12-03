// Attendance Tracker domain constants — ported from the Attendance Tracker
// FastAPI backend's app/core/permissions.py permission-string registry.
// Task_Workflow's own role hierarchy (ROLES/ROLE_HIERARCHY in constants.js)
// stays the primary gate; these permission strings layer on top of it via
// requireAttendancePermission() in middleware/role.middleware.js, stored on
// the existing User.permissions array (no new Role/Permission tables).

const ATTENDANCE_PERMISSIONS = {
  EMPLOYEE_READ: 'employee:read',
  EMPLOYEE_MANAGE: 'employee:manage',
  EMPLOYEE_EXPORT: 'employee:export',
  DEPARTMENT_READ: 'department:read',
  DEPARTMENT_MANAGE: 'department:manage',

  ATTENDANCE_READ: 'attendance:read',
  ATTENDANCE_CORRECT: 'attendance:correct',
  ATTENDANCE_REVIEW_EXCEPTIONS: 'attendance:review_exceptions',
  ATTENDANCE_REPROCESS: 'attendance:reprocess',
  ATTENDANCE_EXPORT: 'attendance:export',
  PERIOD_READ: 'period:read',
  PERIOD_CONFIGURE: 'period:configure',
  PERIOD_FINALIZE: 'period:finalize',

  DEVICE_READ: 'device:read',
  DEVICE_MANAGE: 'device:manage',

  FIELD_SESSION_START: 'field_session:start',
  LOCATION_VIEW_LIVE: 'location:view_live',
  LOCATION_VIEW_HISTORY: 'location:view_history',

  PAYROLL_READ: 'payroll:read',
  PAYROLL_FINALIZE: 'payroll:finalize',
  PAYROLL_MANAGE_CONFIG: 'payroll:manage_config',

  AUDIT_READ: 'audit:read',

  // Work-hours/holiday/week-off configuration (AttendanceStatusRule/Holiday/
  // WorkScheduleConfig writes) — see attendanceStatusRules/holiday/
  // workSchedule controllers.
  RULES_CONFIGURE: 'rules:configure',

  // Leave management — LEAVE_READ views other employees' balances/requests
  // (viewing your own is always allowed, no permission needed); LEAVE_MANAGE
  // administers leave types and balances; LEAVE_APPROVE decides pending
  // requests. See leave.controller.js.
  LEAVE_READ: 'leave:read',
  LEAVE_MANAGE: 'leave:manage',
  LEAVE_APPROVE: 'leave:approve',
};

// Default grants for the source's HR tier — applied here to any
// Task_Workflow user whose `department` is 'HR' at manager+ level (mirrors
// the existing authorizeMarketingApprover precedent) as well as available
// as an explicit opt-in via User.permissions for anyone else who needs a
// subset (e.g. a non-HR-department admin assistant given attendance:export
// only). SUPER_ADMIN-tier (admin+ in Task_Workflow's hierarchy) always
// passes every attendance permission check regardless of this list — see
// requireAttendancePermission.
const HR_TIER_PERMISSIONS = [
  ATTENDANCE_PERMISSIONS.EMPLOYEE_READ,
  ATTENDANCE_PERMISSIONS.DEPARTMENT_READ,
  ATTENDANCE_PERMISSIONS.ATTENDANCE_READ,
  ATTENDANCE_PERMISSIONS.ATTENDANCE_CORRECT,
  ATTENDANCE_PERMISSIONS.ATTENDANCE_REVIEW_EXCEPTIONS,
  ATTENDANCE_PERMISSIONS.ATTENDANCE_EXPORT,
  ATTENDANCE_PERMISSIONS.PERIOD_READ,
  ATTENDANCE_PERMISSIONS.DEVICE_READ,
  ATTENDANCE_PERMISSIONS.LOCATION_VIEW_LIVE,
  ATTENDANCE_PERMISSIONS.LOCATION_VIEW_HISTORY,
  ATTENDANCE_PERMISSIONS.PAYROLL_READ,
  // AUDIT_READ intentionally excluded — matches the source's spec note that
  // audit-log access is SUPER_ADMIN-only, not granted to HR.
];

// HR_TIER_PERMISSIONS above is read/correct-only. HR also needs to actually
// onboard people — create Employee records and, when a user's free-text
// department doesn't match an existing Department yet, create that
// Department too — so this adds the two manage-level codes required for
// that flow. Kept separate (rather than folded into HR_TIER_PERMISSIONS) so
// the original read-tier intent stays visible; finance/control-sensitive
// actions (PAYROLL_FINALIZE, PERIOD_FINALIZE, DEVICE_MANAGE, AUDIT_READ)
// stay admin+-only and are deliberately not added here.
const HR_AUTO_GRANT_PERMISSIONS = [
  ...HR_TIER_PERMISSIONS,
  ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE,
  ATTENDANCE_PERMISSIONS.DEPARTMENT_MANAGE,
  ATTENDANCE_PERMISSIONS.RULES_CONFIGURE,
  ATTENDANCE_PERMISSIONS.LEAVE_READ,
  ATTENDANCE_PERMISSIONS.LEAVE_MANAGE,
  ATTENDANCE_PERMISSIONS.LEAVE_APPROVE,
];

const EMPLOYEE_CATEGORY = { OFFICE: 'OFFICE', FIELD: 'FIELD' };

// HOLIDAY/WEEK_OFF/ON_LEAVE are all auto-derived (see
// attendanceProcessor.service.js#deriveDefaultStatus) for zero-punch days
// against the Holiday calendar, WorkScheduleConfig, and approved
// LeaveRequests respectively — precedence is real punches > ON_LEAVE >
// HOLIDAY > WEEK_OFF > ABSENT.
const ATTENDANCE_STATUSES = [
  'PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'EARLY_LEAVE', 'ON_LEAVE', 'HOLIDAY', 'WEEK_OFF', 'MISSING_PUNCH', 'INCOMPLETE',
];

const ATTENDANCE_EVENT_TYPES = ['CHECK_IN', 'CHECK_OUT', 'UNKNOWN'];
const ATTENDANCE_EVENT_SOURCES = ['DEVICE', 'MOCK', 'MANUAL_CORRECTION', 'SELF_SERVICE', 'KIOSK', 'JISECURE'];

const CORRECTION_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'];

// CLOSED is defined for schema completeness — no code path sets it; periods
// only ever go OPEN -> FINALIZED (one-way, no reopen endpoint).
const ATTENDANCE_PERIOD_STATUSES = ['OPEN', 'CLOSED', 'FINALIZED'];

const DEFAULT_ATTENDANCE_RULES = {
  SHIFT_START_TIME: '09:00',
  SHIFT_END_TIME: '18:00',
  LATE_THRESHOLD_MINUTES: 10,
  HALF_DAY_MIN_HOURS: 4,
  // A very late arrival is treated as a half day even when the employee
  // later completes a checkout. This is separately configurable from the
  // minimum-hours rule so policy can reflect payroll practice.
  HALF_DAY_AFTER_LATE_MINUTES: 240,
  // Checking out this many minutes (or more) before SHIFT_END_TIME derives
  // EARLY_LEAVE — see attendanceProcessor.service.js#deriveStatus.
  EARLY_LEAVE_THRESHOLD_MINUTES: 10,
};

// The only rule keys writable via POST /attendance/rules — kept as an
// explicit allowlist so a typo'd rule_key can't silently create a dead key
// getEffectiveRules never reads.
const CONFIGURABLE_RULE_KEYS = Object.keys(DEFAULT_ATTENDANCE_RULES);

// Location tracking defaults — ported from the Attendance Tracker's
// app/core/config.py Settings. No per-org override mechanism yet (the
// source doesn't have one either — these are process-wide settings there
// too), hardcoded here rather than left as magic numbers in the service.
const LOCATION_DEFAULTS = {
  INTERVAL_SECONDS: 60,
  RETENTION_DAYS: 90,
  LOW_ACCURACY_THRESHOLD_METERS: 50.0,
  ANOMALY_SPEED_KMH: 300.0,
  SESSION_TIMEOUT_HOURS: 16,
};

module.exports = {
  ATTENDANCE_PERMISSIONS,
  HR_TIER_PERMISSIONS,
  HR_AUTO_GRANT_PERMISSIONS,
  EMPLOYEE_CATEGORY,
  ATTENDANCE_STATUSES,
  ATTENDANCE_EVENT_TYPES,
  ATTENDANCE_EVENT_SOURCES,
  CORRECTION_STATUSES,
  ATTENDANCE_PERIOD_STATUSES,
  DEFAULT_ATTENDANCE_RULES,
  CONFIGURABLE_RULE_KEYS,
  LOCATION_DEFAULTS,
};
