'use client';

import {
  formatJoinedOn,
  type CompanyEmployee,
} from '@/lib/company-employees';
import {
  formatDateRange,
  formatDateShort,
  formatMoney,
  formatOvertimeHours,
  formatPayPeriod,
  type CompanyPayslip,
  type PayslipAmounts,
  type PayslipCalc,
  type PayslipTotals,
} from '@/lib/payroll';

/**
 * Phase 8 / 9 - the printable salary slip.
 *
 * Shared by /company/payroll (recruiter prints / shares) and /dashboard
 * ("My Payslips"). `printPayslip()` flags <body> with `payslip-printing`; the
 * matching @media print rules in globals.css then hide everything except the
 * sheet, so the printed page is the slip alone.
 */

export type PayslipSheetData = {
  companyName: string;
  companyContact?: string;
  empId: string;
  employeeName: string;
  employeeContact?: string;
  appliedField?: string;
  joinedOn?: string;
  payPeriod: string;
  currency: string;
  amounts: PayslipAmounts;
  totals: PayslipTotals;
  /** Phase 9 - date range, OT breakdown, absent days, advance + approver. */
  calc?: PayslipCalc;
  notes?: string;
  isShared?: boolean;
};

export function printPayslip() {
  if (typeof window === 'undefined') return;
  document.body.classList.add('payslip-printing');
  const cleanup = () => {
    document.body.classList.remove('payslip-printing');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback for browsers that never fire `afterprint`.
  window.setTimeout(cleanup, 8000);
}

/** Company-side slip (payroll page) from a saved payslip row. */
export function payslipFromCompanySlip(slip: CompanyPayslip, companyName: string): PayslipSheetData {
  return {
    companyName,
    empId: slip.empId,
    employeeName: slip.employeeName,
    employeeContact: slip.employeeEmail,
    appliedField: slip.appliedField,
    joinedOn: slip.joinedOn,
    payPeriod: slip.payPeriod,
    currency: slip.currency,
    amounts: slip.amounts,
    totals: {
      grossSalary: slip.grossSalary,
      totalDeductions: slip.totalDeductions,
      netSalary: slip.netSalary,
    },
    calc: slip.calc,
    notes: slip.notes,
    isShared: slip.isShared,
  };
}

/** Unsaved draft (live preview before the recruiter hits Save). */
export function payslipDraft(
  employee: Pick<CompanyEmployee, 'empId' | 'fullName' | 'email' | 'appliedField' | 'joinedOn'>,
  companyName: string,
  payPeriod: string,
  currency: string,
  amounts: PayslipAmounts,
  totals: PayslipTotals,
  notes = '',
  extra: { calc?: PayslipCalc; isShared?: boolean } = {},
): PayslipSheetData {
  return {
    companyName,
    empId: employee.empId,
    employeeName: employee.fullName,
    employeeContact: employee.email,
    appliedField: employee.appliedField,
    joinedOn: employee.joinedOn,
    payPeriod,
    currency,
    amounts,
    totals,
    calc: extra.calc,
    notes,
    isShared: extra.isShared,
  };
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-gray-200 py-1.5 text-[12px]">
    <span className="text-gray-600">{label}</span>
    <span className="font-semibold tabular-nums text-gray-900">{value}</span>
  </div>
);

const Cell = ({ label, value }: { label: string; value: string }) => (
  <div>
    <p className="text-[9px] font-bold uppercase tracking-wider text-gray-400">{label}</p>
    <p className="mt-0.5 text-[12px] font-semibold text-gray-900">{value || '—'}</p>
  </div>
);

export default function PayslipSheet({ data }: { data: PayslipSheetData }) {
  const currency = data.currency || 'PKR';
  const calc = data.calc;
  const rangeText = calc?.periodStart || calc?.periodEnd
    ? formatDateRange(calc?.periodStart || '', calc?.periodEnd || '')
    : '';
  // Overtime detail: "1h 30m @ 500.00/hour" when the per-hour figures were used.
  const overtimeTime = calc ? formatOvertimeHours(calc.overtimeHours, calc.overtimeMinutes) : '';
  const overtimeRate = Number(calc?.overtimeRate) || 0;
  const overtimeDetail = `${overtimeTime}${overtimeTime && overtimeRate > 0 ? ` @ ${formatMoney(overtimeRate)}/hour` : ''}`;
  const absentDays = Number(calc?.absentDays) || 0;
  const perDaySalary = Number(calc?.perDaySalary) || 0;
  const earned = [
    { label: 'Basic salary', value: data.amounts.basicSalary },
    { label: 'House rent allowance', value: data.amounts.houseRentAllowance },
    { label: 'Medical allowance', value: data.amounts.medicalAllowance },
    { label: 'Transport allowance', value: data.amounts.transportAllowance },
    { label: 'Other allowance', value: data.amounts.otherAllowance },
    { label: 'Bonus', value: data.amounts.bonus },
    {
      label: overtimeDetail ? `Overtime (${overtimeDetail})` : 'Overtime',
      value: data.amounts.overtime,
    },
  ];
  const deducted = [
    { label: 'EOBI / social security', value: data.amounts.eobi },
    {
      label:
        absentDays > 0
          ? `Absent deduction (${absentDays} day${absentDays === 1 ? '' : 's'}${perDaySalary > 0 ? ` @ ${formatMoney(perDaySalary)}/day` : ''})`
          : 'Absent deduction',
      value: data.amounts.absentDeduction,
    },
    {
      label: calc?.advanceDate
        ? `Advance salary (paid ${formatDateShort(calc.advanceDate)})`
        : 'Advance salary',
      value: data.amounts.advanceSalary,
    },
    { label: 'Other deduction', value: data.amounts.otherDeduction },
  ];

  return (
    <div
      id="payslip-print"
      className="payslip-sheet mx-auto w-full max-w-[760px] bg-white p-8 text-gray-900"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-gray-900 pb-4">
        <div>
          <p className="text-lg font-extrabold uppercase tracking-wide">{data.companyName || 'Company'}</p>
          {data.companyContact ? (
            <p className="mt-0.5 text-[11px] text-gray-500">{data.companyContact}</p>
          ) : null}
          <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.2em] text-gray-400">Salary slip</p>
        </div>
        <div className="text-right">
          <p className="text-sm font-extrabold text-gray-900">{formatPayPeriod(data.payPeriod)}</p>
          <p className="mt-0.5 text-[11px] text-gray-500">
            {rangeText ? `Salary from ${formatDateShort(calc?.periodStart || '')} to ${formatDateShort(calc?.periodEnd || '')}` : `Pay period ${data.payPeriod || '—'}`}
          </p>
          {data.isShared ? (
            <p className="mt-1 inline-block rounded-full border border-emerald-300 px-2 py-0.5 text-[9px] font-bold text-emerald-700">
              SHARED WITH EMPLOYEE
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        <Cell label="Employee ID" value={data.empId} />
        <Cell label="Employee name" value={data.employeeName} />
        <Cell label="Joining date" value={formatJoinedOn(data.joinedOn || '')} />
        <Cell label="Applied field" value={data.appliedField || ''} />
        <Cell label="Contact" value={data.employeeContact || ''} />
        <Cell label="Currency" value={currency} />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div>
          <p className="mb-1 border-b border-gray-900 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-gray-700">
            Earnings
          </p>
          {earned.map((item) => (
            <Row key={item.label} label={item.label} value={formatMoney(item.value)} />
          ))}
          <div className="mt-1.5 flex items-baseline justify-between gap-3 text-[12px] font-extrabold">
            <span>Gross salary</span>
            <span className="tabular-nums">{formatMoney(data.totals.grossSalary)}</span>
          </div>
        </div>
        <div>
          <p className="mb-1 border-b border-gray-900 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-gray-700">
            Deductions
          </p>
          {deducted.map((item) => (
            <Row key={item.label} label={item.label} value={formatMoney(item.value)} />
          ))}
          <div className="mt-1.5 flex items-baseline justify-between gap-3 text-[12px] font-extrabold">
            <span>Total deductions</span>
            <span className="tabular-nums">{formatMoney(data.totals.totalDeductions)}</span>
          </div>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-gray-900 px-4 py-3">
        <span className="text-[11px] font-extrabold uppercase tracking-wider">Net salary payable</span>
        <span className="text-lg font-extrabold tabular-nums">
          {currency} {formatMoney(data.totals.netSalary)}
        </span>
      </div>

      {data.notes ? (
        <div className="mt-4">
          <p className="text-[9px] font-bold uppercase tracking-wider text-gray-400">Notes</p>
          <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-gray-700">{data.notes}</p>
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-end justify-between gap-6 border-t border-gray-200 pt-4">
        <div>
          <div className="h-10 w-48 border-b border-gray-400" />
          <p className="mt-1 text-[9px] font-bold uppercase tracking-wider text-gray-500">
            Signature and stamp by authorized person / entity
          </p>
          {calc?.approvedBy ? (
            <p className="mt-0.5 text-[11px] font-semibold text-gray-800">Approved by: {calc.approvedBy}</p>
          ) : null}
        </div>
        <div className="text-right text-[10px] text-gray-400">
          <p>Computer-generated salary slip.</p>
          <p className="font-semibold text-gray-500">CVNova Payroll</p>
        </div>
      </div>
    </div>
  );
}
