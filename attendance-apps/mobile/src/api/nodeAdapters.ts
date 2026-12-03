/**
 * Maps the Node backend's (Task_Workflow/backero-backend) camelCase field
 * names and `{success, message, ...data}` envelope onto this app's existing
 * snake_case client types (types/models.ts, still mirroring the old Python
 * backend's schemas). Keeping the mapping here, at the API boundary, means
 * every screen stays untouched by the backend swap.
 */
import type {AdvanceRequest, AttendanceRecord, Employee, Holiday, PayrollRecord, TeamAttendanceRow, WorkSchedule} from '../types/models';

interface NodeAttendance {
  _id: string;
  employeeId: string;
  attendancePeriodId: string | null;
  attendanceDate: string;
  checkIn: string | null;
  checkOut: string | null;
  status: AttendanceRecord['status'];
  isCorrected: boolean;
  correctionHistory: unknown[];
}

export function mapAttendance(row: NodeAttendance): AttendanceRecord {
  return {
    id: row._id,
    employee_id: row.employeeId,
    attendance_period_id: row.attendancePeriodId ?? '',
    attendance_date: row.attendanceDate,
    check_in: row.checkIn,
    check_out: row.checkOut,
    status: row.status,
    is_corrected: row.isCorrected,
    correction_history: row.correctionHistory ?? [],
  };
}

interface NodeTeamAttendanceRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  departmentName: string | null;
  status: TeamAttendanceRow['status'];
  checkIn: string | null;
  checkOut: string | null;
  isCorrected: boolean;
}

export function mapTeamAttendanceRow(row: NodeTeamAttendanceRow): TeamAttendanceRow {
  return {
    employee_id: row.employeeId,
    employee_code: row.employeeCode,
    full_name: row.fullName,
    department_name: row.departmentName,
    status: row.status,
    check_in: row.checkIn,
    check_out: row.checkOut,
    is_corrected: row.isCorrected,
  };
}

interface NodeEmployee {
  _id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  departmentId: string;
  designationId: string;
  category: Employee['category'];
  dateOfJoining: string;
  createdAt: string;
  updatedAt: string;
}

export function mapEmployee(row: NodeEmployee): Employee {
  return {
    id: row._id,
    user_id: row.userId,
    employee_code: row.employeeCode,
    full_name: row.fullName,
    email: row.email,
    phone: row.phone,
    department_id: row.departmentId,
    designation_id: row.designationId,
    category: row.category,
    date_of_joining: row.dateOfJoining,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

interface NodeHoliday {
  _id: string;
  name: string;
  date: string;
  isRecurringAnnually: boolean;
}

export function mapHoliday(row: NodeHoliday): Holiday {
  return {
    id: row._id,
    name: row.name,
    date: row.date,
    is_recurring_annually: row.isRecurringAnnually,
  };
}

interface NodeWorkSchedule {
  _id: string;
  weekOffDays: number[];
  effectiveFrom: string;
}

export function mapWorkSchedule(row: NodeWorkSchedule): WorkSchedule {
  return {
    id: row._id,
    week_off_days: row.weekOffDays,
    effective_from: row.effectiveFrom,
  };
}

interface NodePayrollRecord {
  _id: string;
  basicEarnings: number;
  deductions: number;
  netSalary: number;
  isFinalized: boolean;
  createdAt: string;
}

export function mapPayrollRecord(row: NodePayrollRecord): PayrollRecord {
  return {
    id: row._id,
    basic_earnings: row.basicEarnings,
    deductions: row.deductions,
    net_salary: row.netSalary,
    is_finalized: row.isFinalized,
    created_at: row.createdAt,
  };
}

interface NodeAdvance {
  _id: string;
  requestedAmount: number;
  approvedAmount: number | null;
  monthlyInstallment: number | null;
  remainingBalance: number | null;
  reason: string;
  status: AdvanceRequest['status'];
  createdAt: string;
}

export function mapAdvance(row: NodeAdvance): AdvanceRequest {
  return {
    id: row._id,
    requested_amount: row.requestedAmount,
    approved_amount: row.approvedAmount,
    monthly_installment: row.monthlyInstallment,
    remaining_balance: row.remainingBalance,
    reason: row.reason,
    status: row.status,
    created_at: row.createdAt,
  };
}
