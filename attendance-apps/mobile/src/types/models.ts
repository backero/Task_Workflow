/**
 * Client-side mirrors of backend response schemas (backend/app/schemas/*).
 * Kept minimal — only the fields screens actually read — rather than a full
 * 1:1 schema copy, since `packages/shared-types` (populated incrementally
 * per docs/roadmap.md) is the eventual source of truth once contracts
 * stabilize across all clients.
 */

export type EmployeeCategory = 'OFFICE' | 'FIELD';

export interface Employee {
  id: string;
  user_id: string | null;
  employee_code: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  department_id: string;
  designation_id: string;
  category: EmployeeCategory;
  date_of_joining: string;
  created_at: string;
  updated_at: string;
}

export type AttendanceStatus =
  | 'PRESENT'
  | 'ABSENT'
  | 'LATE'
  | 'EARLY_LEAVE'
  | 'HALF_DAY'
  | 'ON_LEAVE'
  | 'HOLIDAY'
  | 'WEEK_OFF'
  | 'MISSING_PUNCH'
  | 'INCOMPLETE';

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  attendance_period_id: string;
  attendance_date: string;
  check_in: string | null;
  check_out: string | null;
  status: AttendanceStatus;
  is_corrected: boolean;
  correction_history: unknown[];
}

/** One row of GET /attendance/today — an admin/manager's team-wide view,
 * distinct from AttendanceRecord (that one is always the signed-in user's
 * own history). `status` is null for an employee with no Attendance row
 * derived yet today (e.g. hasn't punched and no default-status day has
 * run), not an error state. */
export interface TeamAttendanceRow {
  employee_id: string;
  employee_code: string;
  full_name: string;
  department_name: string | null;
  status: AttendanceStatus | null;
  check_in: string | null;
  check_out: string | null;
  is_corrected: boolean;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export type SessionEndReason = 'MANUAL' | 'TIMEOUT' | 'APP_KILLED' | 'ADMIN_STOPPED';

export interface FieldSessionStartResponse {
  id: string;
  employee_id: string;
  started_at: string;
  location_interval_seconds: number;
}

export interface FieldSessionResponse {
  id: string;
  employee_id: string;
  started_at: string;
  ended_at: string | null;
  end_reason: SessionEndReason | null;
}

export interface LocationPointPayload {
  client_point_id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  device_info: string | null;
  recorded_at: string;
}

export interface LocationBatchResponse {
  accepted_count: number;
  duplicate_count: number;
}

export interface Holiday {
  id: string;
  name: string;
  date: string;
  is_recurring_annually: boolean;
}

export interface WorkSchedule {
  id: string;
  week_off_days: number[];
  effective_from: string;
}

export interface PayrollRecord {
  id: string;
  basic_earnings: number;
  deductions: number;
  net_salary: number;
  is_finalized: boolean;
  created_at: string;
}

export type AdvanceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CLOSED';

export interface AdvanceRequest {
  id: string;
  requested_amount: number;
  approved_amount: number | null;
  monthly_installment: number | null;
  remaining_balance: number | null;
  reason: string;
  status: AdvanceStatus;
  created_at: string;
}
