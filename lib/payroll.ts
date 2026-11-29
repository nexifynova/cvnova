/**
 * Phase 8 - Company payroll / salary slips.
 *
 * Pure helpers shared by:
 *   - /company/payroll (recruiter side: calc + print)
 *   - /api/company/payslips (server-side totals, never trusts the client)
 *   - /api/employee/payslips + /dashboard ("My Payslips")
 *
 * Client-safe on purpose: no Node-only imports.
 */

export type PayslipAmounts = {
  basicSalary: number;
  houseRentAllowance: number;
  medicalAllowance: number;
  transportAllowance: number;
  otherAllowance: number;
  bonus: number;
  overtime: number;
  eobi: number;
  absentDeduction: number;
  /** Phase 9 - advance salary already paid, recovered from this month. */
  advanceSalary: number;
  otherDeduction: number;
};

/** Phase 9 - the calculation inputs stored next to the amounts. */
export type PayslipCalc = {
  /** YYYY-MM-DD, inclusive salary date range. */
  periodStart: string;
  periodEnd: string;
  overtimeHours: number;
  overtimeMinutes: number;
  /** Hourly overtime rate. */
  overtimeRate: number;
  /** Snapshot of basicSalary / days in the pay period. */
  perDaySalary: number;
  absentDays: number;
  advanceDate: string;
  /** Concern person who approved the salary (company-level setting). */
  approvedBy: string;
};

/** The single per-company salary approver. */
export type CompanyPayrollSettings = {
  approverName: string;
  approverDesignation: string;
};

/** Phase 9 - one saved salary increment (Previous + Increment = Current). */
export type EmployeeIncrement = {
  id: string;
  employeeId: string;
  /** YYYY-MM-DD the new salary starts from. */
  effectiveDate: string;
  previousSalary: number;
  incrementPercent: number;
  incrementAmount: number;
  newSalary: number;
  notes: string;
  createdAt: string;
};

/** Phase 10 - one line of the overhead audit trail. */
export type OverheadAdjustmentAction = 'create' | 'adjust' | 'delete' | 'restore';

export type CompanyOverheadAdjustment = {
  id: string;
  overheadId: string;
  action: OverheadAdjustmentAction;
  /** +500 = added, -500 = subtracted. */
  delta: number;
  amountBefore: number;
  amountAfter: number;
  notes: string;
  createdAt: string;
};

/** Phase 9 - a non-salary company expense for one month. */
export type CompanyOverhead = {
  id: string;
  /** YYYY-MM */
  period: string;
  label: string;
  amount: number;
  notes: string;
  /** Phase 10 - the amount it was added with (audit baseline). */
  originalAmount: number;
  /** Phase 10 - soft deleted rows stay in the report with amount 0. */
  isDeleted: boolean;
  deletedAt: string;
  deletedAmount: number;
  /** Phase 10 - every + / - / delete / restore event, oldest first. */
  adjustments: CompanyOverheadAdjustment[];
  createdAt: string;
};

/** Phase 9 - one CV shared with one company (checkbox list on /dashboard). */
export type DocumentCompanyShare = {
  documentId: string;
  companyId: string;
  companyName: string;
  sharedAt: string;
};

export type PayslipTotals = {
  grossSalary: number;
  totalDeductions: number;
  netSalary: number;
};

export type CompanyPayslip = {
  id: string;
  employeeId: string;
  employeeUserId: string | null;
  empId: string;
  employeeName: string;
  employeeEmail: string;
  appliedField: string;
  joinedOn: string;
  payPeriod: string;
  currency: string;
  amounts: PayslipAmounts;
  grossSalary: number;
  totalDeductions: number;
  netSalary: number;
  /** Phase 9 calculation inputs (all default to 0 / '' on legacy slips). */
  calc: PayslipCalc;
  notes: string;
  isShared: boolean;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Slip as the employee sees it on their own dashboard. */
export type EmployeePayslip = CompanyPayslip & { companyName: string };

export const EMPTY_PAYSLIP_AMOUNTS: PayslipAmounts = {
  basicSalary: 0,
  houseRentAllowance: 0,
  medicalAllowance: 0,
  transportAllowance: 0,
  otherAllowance: 0,
  bonus: 0,
  overtime: 0,
  eobi: 0,
  absentDeduction: 0,
  advanceSalary: 0,
  otherDeduction: 0,
};

export const EMPTY_PAYSLIP_CALC: PayslipCalc = {
  periodStart: '',
  periodEnd: '',
  overtimeHours: 0,
  overtimeMinutes: 0,
  overtimeRate: 0,
  perDaySalary: 0,
  absentDays: 0,
  advanceDate: '',
  approvedBy: '',
};

/** `YYYY-MM` - the value an `<input type="month">` produces. */
export const PAYSLIP_PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const PAYSLIP_CURRENCIES = [
  'PKR',
  'USD',
  'GBP',
  'EUR',
  'AED',
  'SAR',
  'INR',
  'BDT',
  'CAD',
  'AUD',
  'NGN',
  'ZAR',
  'TRY',
  'MYR',
  'IDR',
] as const;

/** Non-negative, two-decimal money value (never NaN / never negative). */
export const money = (value: unknown): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100) / 100;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Salary formula used by both the form preview and the API:
 *   gross      = basic + allowances + bonus + overtime
 *   deductions = EOBI + absent deduction + advance salary + other deduction
 *   net        = gross - deductions
 */
export function computePayslipTotals(input: Partial<PayslipAmounts>): PayslipTotals {
  const grossSalary = round2(
    money(input.basicSalary) +
      money(input.houseRentAllowance) +
      money(input.medicalAllowance) +
      money(input.transportAllowance) +
      money(input.otherAllowance) +
      money(input.bonus) +
      money(input.overtime),
  );
  const totalDeductions = round2(
    money(input.eobi) +
      money(input.absentDeduction) +
      money(input.advanceSalary) +
      money(input.otherDeduction),
  );
  return { grossSalary, totalDeductions, netSalary: round2(grossSalary - totalDeductions) };
}

/** Normalises a partial / untrusted amounts object into the full shape. */
export function normalizePayslipAmounts(input: any): PayslipAmounts {
  const source = input && typeof input === 'object' ? input : {};
  const pick = (camel: string, snake: string) => money(source[camel] ?? source[snake]);
  return {
    basicSalary: pick('basicSalary', 'basic_salary'),
    houseRentAllowance: pick('houseRentAllowance', 'house_rent_allowance'),
    medicalAllowance: pick('medicalAllowance', 'medical_allowance'),
    transportAllowance: pick('transportAllowance', 'transport_allowance'),
    otherAllowance: pick('otherAllowance', 'other_allowance'),
    bonus: pick('bonus', 'bonus'),
    overtime: pick('overtime', 'overtime'),
    eobi: pick('eobi', 'eobi'),
    absentDeduction: pick('absentDeduction', 'absent_deduction'),
    advanceSalary: pick('advanceSalary', 'advance_salary'),
    otherDeduction: pick('otherDeduction', 'other_deduction'),
  };
}

const toText = (value: unknown): string => String(value ?? '').trim();

const toDateOnly = (value: unknown): string => {
  const raw = toText(value);
  if (!raw) return '';
  const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : '';
};

/** Row (snake_case, numeric as string) -> view model (camelCase, numbers). */
export function mapCompanyPayslip(row: any): CompanyPayslip {
  const amounts = normalizePayslipAmounts(row);
  const computed = computePayslipTotals(amounts);
  const stored = (value: unknown, fallback: number) =>
    value === null || value === undefined || value === '' ? fallback : money(value);
  const rowPeriod = toText(row?.pay_period);
  const bounds = monthBounds(rowPeriod);
  return {
    id: String(row?.id || ''),
    employeeId: row?.employee_id ? String(row.employee_id) : '',
    employeeUserId: row?.employee_user_id ? String(row.employee_user_id) : null,
    empId: toText(row?.emp_id),
    employeeName: toText(row?.employee_name) || 'Employee',
    employeeEmail: toText(row?.employee_email),
    appliedField: toText(row?.applied_field),
    joinedOn: toDateOnly(row?.joined_on),
    payPeriod: toText(row?.pay_period),
    currency: toText(row?.currency).toUpperCase() || 'PKR',
    amounts,
    // Stored totals win when present so a historic slip keeps its snapshot.
    grossSalary: stored(row?.gross_salary, computed.grossSalary),
    totalDeductions: stored(row?.total_deductions, computed.totalDeductions),
    netSalary: stored(row?.net_salary, computed.netSalary),
    calc: {
      // Legacy slips saved before Phase 9 fall back to the calendar month.
      periodStart: toDateOnly(row?.period_start) || bounds.start,
      periodEnd: toDateOnly(row?.period_end) || bounds.end,
      overtimeHours: money(row?.overtime_hours),
      overtimeMinutes: Math.min(59, Math.max(0, Math.round(Number(row?.overtime_minutes) || 0))),
      overtimeRate: money(row?.overtime_rate),
      perDaySalary: money(row?.per_day_salary),
      absentDays: money(row?.absent_days),
      advanceDate: toDateOnly(row?.advance_date),
      approvedBy: toText(row?.approved_by),
    },
    notes: toText(row?.notes),
    isShared: row?.is_shared === true,
    sharedAt: row?.shared_at ? String(row.shared_at) : null,
    createdAt: row?.created_at ? String(row.created_at) : '',
    updatedAt: row?.updated_at ? String(row.updated_at) : '',
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Row -> view model for one saved salary increment. */
export function mapEmployeeIncrement(row: any): EmployeeIncrement {
  return {
    id: String(row?.id || ''),
    employeeId: row?.employee_id ? String(row.employee_id) : '',
    effectiveDate: toDateOnly(row?.effective_date),
    previousSalary: money(row?.previous_salary),
    incrementPercent: money(row?.increment_percent),
    incrementAmount: money(row?.increment_amount),
    newSalary: money(row?.new_salary),
    notes: toText(row?.notes),
    createdAt: row?.created_at ? String(row.created_at) : '',
  };
}

/** Row -> view model for one overhead audit event. */
export function mapCompanyOverheadAdjustment(row: any): CompanyOverheadAdjustment {
  const action = toText(row?.action).toLowerCase();
  return {
    id: String(row?.id || ''),
    overheadId: row?.overhead_id ? String(row.overhead_id) : '',
    action: (['create', 'adjust', 'delete', 'restore'].includes(action)
      ? action
      : 'adjust') as OverheadAdjustmentAction,
    delta: Math.round((Number(row?.delta) || 0) * 100) / 100,
    amountBefore: money(row?.amount_before),
    amountAfter: money(row?.amount_after),
    notes: toText(row?.notes),
    createdAt: row?.created_at ? String(row.created_at) : '',
  };
}

/** Row -> view model for one month-wise overhead (with its audit trail). */
export function mapCompanyOverhead(row: any): CompanyOverhead {
  const rawEvents = row?.adjustments ?? row?.company_overhead_adjustments;
  const adjustments = (Array.isArray(rawEvents) ? rawEvents : [])
    .map(mapCompanyOverheadAdjustment)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const amount = money(row?.amount);
  const originalAmount = money(row?.original_amount) || adjustments[0]?.amountAfter || amount;
  const isDeleted = row?.is_deleted === true;
  return {
    id: String(row?.id || ''),
    period: toText(row?.period),
    label: toText(row?.label) || 'Overhead',
    amount,
    notes: toText(row?.notes),
    originalAmount,
    isDeleted,
    deletedAt: row?.deleted_at ? String(row.deleted_at) : '',
    deletedAmount: money(row?.deleted_amount),
    adjustments,
    createdAt: row?.created_at ? String(row.created_at) : '',
  };
}

/** Increments grouped by employee, newest effective date first. */
export function incrementsByEmployee(increments: EmployeeIncrement[]): Map<string, EmployeeIncrement[]> {
  const grouped = new Map<string, EmployeeIncrement[]>();
  for (const increment of increments) {
    if (!increment.employeeId) continue;
    const list = grouped.get(increment.employeeId);
    if (list) list.push(increment);
    else grouped.set(increment.employeeId, [increment]);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : a.effectiveDate > b.effectiveDate ? -1 : 0));
  }
  return grouped;
}

/** "2026-11" -> "November 2026" (timezone safe, no Date parsing). */
export function formatPayPeriod(value: string): string {
  const match = toText(value).match(/^(\d{4})-(\d{2})$/);
  if (!match) return toText(value) || '-';
  const month = MONTH_NAMES[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : value;
}

/** Local (not UTC) current month as YYYY-MM. */
export function currentPayPeriod(now: Date = new Date()): string {
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60 * 1000).toISOString().slice(0, 7);
}

/** 1234.5 -> "1,234.50" (no currency symbol, print friendly). */
export function formatMoney(value: unknown): string {
  const amount = money(value);
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 1234.5 + "PKR" -> "PKR 1,234.50" */
export function formatSalary(value: unknown, currency = 'PKR'): string {
  return `${(toText(currency) || 'PKR').toUpperCase()} ${formatMoney(value)}`;
}

/** Latest slip per employee (used for the compliance table column). */
export function latestPayslipByEmployee(payslips: CompanyPayslip[]): Map<string, CompanyPayslip> {
  const latest = new Map<string, CompanyPayslip>();
  for (const slip of payslips) {
    if (!slip.employeeId) continue;
    const current = latest.get(slip.employeeId);
    if (!current) {
      latest.set(slip.employeeId, slip);
      continue;
    }
    if (slip.payPeriod > current.payPeriod) {
      latest.set(slip.employeeId, slip);
      continue;
    }
    if (slip.payPeriod === current.payPeriod && slip.updatedAt > current.updatedAt) {
      latest.set(slip.employeeId, slip);
    }
  }
  return latest;
}

/** Finds the saved slip for one employee + month (edit-in-place). */
export function findPayslip(
  payslips: CompanyPayslip[],
  employeeId: string,
  payPeriod: string,
): CompanyPayslip | undefined {
  return payslips.find((slip) => slip.employeeId === employeeId && slip.payPeriod === payPeriod);
}

/* ------------------------------------------------------------------ *
 * Phase 9 - date ranges, overtime, absent days, advance salary and
 * salary increments. All pure so the form preview and the API agree.
 * ------------------------------------------------------------------ */

export const PAYSLIP_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const toInt = (value: unknown, min: number, max: number): number => {
  const parsed = Math.round(Number(value) || 0);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
};

/** Calendar days in a month - no Date object, so SSR/prerender is stable. */
export function daysInMonth(year: number, month: number): number {
  if (!year || month < 1 || month > 12) return 30;
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** "2026-11" -> { start: '2026-11-01', end: '2026-11-30', days: 30 }. */
export function monthBounds(payPeriod: string): { start: string; end: string; days: number } {
  const match = toText(payPeriod).match(/^(\d{4})-(\d{2})$/);
  if (!match) return { start: '', end: '', days: 30 };
  const days = daysInMonth(Number(match[1]), Number(match[2]));
  return {
    start: `${match[1]}-${match[2]}-01`,
    end: `${match[1]}-${match[2]}-${String(days).padStart(2, '0')}`,
    days,
  };
}

/** Inclusive day count between two YYYY-MM-DD values (0 when invalid). */
export function countDaysInRange(start: string, end: string): number {
  const from = toDateOnly(start);
  const to = toDateOnly(end);
  if (!from || !to || to < from) return 0;
  const toEpochDay = (value: string): number => {
    const [year, month, day] = value.split('-').map((part) => Number(part));
    return Math.floor(Date.UTC(year, (month || 1) - 1, day || 1) / 86_400_000);
  };
  return toEpochDay(to) - toEpochDay(from) + 1;
}

/**
 * Days a salary is spread over: the saved date range when it is complete,
 * otherwise the calendar month of the pay period.
 */
export function payPeriodDays(periodStart: string, periodEnd: string, payPeriod: string): number {
  const count = countDaysInRange(periodStart, periodEnd);
  return count > 0 ? count : monthBounds(payPeriod).days;
}

/** basic salary / number of salary days (never divides by zero). */
export function calcPerDaySalary(basicSalary: unknown, days: unknown): number {
  const total = money(basicSalary);
  const span = Math.round(Number(days) || 0);
  if (total <= 0 || span <= 0) return 0;
  return round2(total / span);
}

/** hours + minutes -> decimal hours ("1h 30m" = 1.5). */
export function overtimeHoursDecimal(hours: unknown, minutes: unknown): number {
  return round2(money(hours) + toInt(minutes, 0, 59) / 60);
}

/**
 * Overtime pay for a per-hour amount:
 *
 *   amount = (per hour / 60) x (hours x 60 + minutes)
 *
 * The hourly amount is split into one minute and multiplied by the minutes
 * logged, so the result is exact for any mix of hours and minutes:
 *   500/hour with 1h 30m -> 500 / 60 x 90 = 750.00
 *   500/hour with 45m    -> 500 / 60 x 45 = 375.00
 *
 * Returns 0 when no per-hour amount is typed, so overtime is never invented.
 */
export function calcOvertimeAmount(rate: unknown, hours: unknown, minutes: unknown): number {
  const perHour = money(rate);
  const totalMinutes = money(hours) * 60 + toInt(minutes, 0, 59);
  if (perHour <= 0 || totalMinutes <= 0) return 0;
  return round2((perHour / 60) * totalMinutes);
}

/** per-day salary x absent days. */
export function calcAbsentDeduction(perDaySalary: unknown, absentDays: unknown): number {
  const perDay = money(perDaySalary);
  const days = money(absentDays);
  if (perDay <= 0 || days <= 0) return 0;
  return round2(perDay * days);
}

/** % of the previous salary -> increment amount. */
export function incrementAmountFromPercent(previousSalary: unknown, percent: unknown): number {
  const base = money(previousSalary);
  const pct = money(percent);
  if (base <= 0 || pct <= 0) return 0;
  return round2((base * pct) / 100);
}

/** increment amount -> % of the previous salary. */
export function incrementPercentFromAmount(previousSalary: unknown, amount: unknown): number {
  const base = money(previousSalary);
  const inc = money(amount);
  if (base <= 0 || inc <= 0) return 0;
  return round2((inc / base) * 100);
}

/**
 * Trusted server-side normalisation of the Phase 9 calc inputs.
 * perDaySalary is always recomputed from the basic salary and the number of
 * salary days, so a crafted request cannot inflate or shrink a slip.
 */
export function normalizePayslipCalc(
  input: any,
  payPeriod: string,
  options: { basicSalary?: number; approvedBy?: string } = {},
): PayslipCalc {
  const source = input && typeof input === 'object' ? input : {};
  const bounds = monthBounds(payPeriod);
  const start = toDateOnly(source.periodStart ?? source.period_start) || bounds.start;
  let end = toDateOnly(source.periodEnd ?? source.period_end) || bounds.end;
  if (start && end && end < start) end = start;
  const days = payPeriodDays(start, end, payPeriod);
  return {
    periodStart: start,
    periodEnd: end,
    overtimeHours: money(source.overtimeHours ?? source.overtime_hours),
    overtimeMinutes: toInt(source.overtimeMinutes ?? source.overtime_minutes, 0, 59),
    overtimeRate: money(source.overtimeRate ?? source.overtime_rate),
    perDaySalary: calcPerDaySalary(options.basicSalary, days),
    absentDays: money(source.absentDays ?? source.absent_days),
    advanceDate: toDateOnly(source.advanceDate ?? source.advance_date),
    approvedBy: toText(options.approvedBy ?? source.approvedBy ?? source.approved_by),
  };
}

/**
 * Applies the derived calculation on top of the typed amounts:
 *
 *   absentDeduction <- per-day salary x absent days (always recomputed)
 *   overtime        <- (per hour / 60) x (hours x 60 + minutes), when a per-hour
 *                      amount is typed, otherwise the typed lump sum
 *
 * The absent deduction is derived on every pass, so clearing the absent days
 * (or the basic salary) drops it straight back to 0 instead of holding on to the
 * previous figure. Overtime without a per-hour amount keeps its typed value, so
 * a lump-sum entry still works and an untouched slip still shows 0 (never a
 * made-up 750). The advance salary is simply carried through as a deduction.
 */
export function applyPayslipCalc(amounts: PayslipAmounts, calc: PayslipCalc): PayslipAmounts {
  const absentDeduction = calcAbsentDeduction(calc.perDaySalary, calc.absentDays);
  const overtime =
    calc.overtimeRate > 0
      ? calcOvertimeAmount(calc.overtimeRate, calc.overtimeHours, calc.overtimeMinutes)
      : amounts.overtime;
  return { ...amounts, absentDeduction, overtime };
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 22 -> "22nd". */
export function ordinal(day: number): string {
  const suffix =
    day % 100 >= 11 && day % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][day % 10] || 'th';
  return `${day}${suffix}`;
}

/** "2026-11-01" -> "1st November 2026". */
export function formatDateLong(value: string): string {
  const date = toDateOnly(value);
  if (!date) return '';
  const [year, month, day] = date.split('-').map((part) => Number(part));
  const monthName = MONTH_NAMES[(month || 1) - 1];
  if (!monthName) return date;
  return `${ordinal(day)} ${monthName} ${year}`;
}

/** "2026-11-01" -> "1st Nov 2026" (print friendly). */
export function formatDateShort(value: string): string {
  const date = toDateOnly(value);
  if (!date) return '';
  const [year, month, day] = date.split('-').map((part) => Number(part));
  const monthName = MONTHS_SHORT[(month || 1) - 1];
  if (!monthName) return date;
  return `${ordinal(day)} ${monthName} ${year}`;
}

/** "1st Nov 2026 - 30th Nov 2026" (or one side when the range is partial). */
export function formatDateRange(start: string, end: string): string {
  const from = formatDateShort(start);
  const to = formatDateShort(end);
  if (from && to) return `${from} - ${to}`;
  return from || to || '';
}

/** "12h 30m" / "8h" / "" - used in the overtime row label. */
export function formatOvertimeHours(hours: unknown, minutes: unknown): string {
  const h = money(hours);
  const m = toInt(minutes, 0, 59);
  if (!h && !m) return '';
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}
