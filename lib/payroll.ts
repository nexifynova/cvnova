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
  otherDeduction: number;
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
  otherDeduction: 0,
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
 *   deductions = EOBI + absent deduction + other deduction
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
    money(input.eobi) + money(input.absentDeduction) + money(input.otherDeduction),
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
