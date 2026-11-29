'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CalendarDays,
  Clock,
  FileText,
  Loader2,
  LogOut,
  Printer,
  Receipt,
  RefreshCw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { authedFetch, supabase } from '@/lib/supabase';
import PayslipSheet, { payslipDraft, printPayslip } from '@/components/company/PayslipSheet';
import { formatJoinedOn, type CompanyEmployee } from '@/lib/company-employees';
import {
  EMPTY_PAYSLIP_AMOUNTS,
  PAYSLIP_CURRENCIES,
  applyPayslipCalc,
  calcAbsentDeduction,
  calcOvertimeAmount,
  calcPerDaySalary,
  computePayslipTotals,
  currentPayPeriod,
  findPayslip,
  formatPayPeriod,
  formatSalary,
  latestPayslipByEmployee,
  money,
  monthBounds,
  payPeriodDays,
  type CompanyPayslip,
  type PayslipAmounts,
  type PayslipCalc,
} from '@/lib/payroll';

/**
 * Phase 8 / 9 - /company/payroll
 *
 * The recruiter's payroll desk: pick an employee from the compliance roster,
 * choose the pay month and the salary date range, log overtime (per-hour amount,
 * hours and minutes), absent days and an advance salary, then type the remaining
 * salary parts - the slip is generated live on the right. Overtime and the
 * absent deduction are the only derived figures:
 *
 *   overtime        = (per hour / 60) x (hours x 60 + minutes)
 *   absentDeduction = (basic / salary days) x absent days
 *
 * Both are recomputed on every keystroke, so clearing the absent days (or the
 * per-hour amount) drops the figure back to 0 immediately - an old calculated
 * value is never carried over.
 *
 * Basic salary always starts from the salary appointed on the compliance roster:
 * the latest appointed salary wins over an older saved slip, so a raise cannot be
 * hidden. The amber note above the form explains the difference and offers the
 * saved figure back for historic months.
 *
 * The editor is only reloaded when the record on the desk changes (employee, pay
 * month, saved version or appointed salary). Re-fetching the lists therefore
 * never rewrites a field the recruiter typed but has not saved - nothing is
 * written to the database until Save / Save & share is pressed.
 *
 * Save keeps it internal, "Save & share" publishes it to the employee's own
 * dashboard ("My Payslips"), and Print sends the sheet alone to the printer via
 * `printPayslip()`.
 *
 * The salary approver is a single company-level setting printed above the
 * signature line. Totals are recomputed once more on the server, so nothing
 * here is trusted.
 */

type Flags = { payroll: boolean; payslipSharing: boolean; employeeCv: boolean };

type AmountForm = Record<keyof PayslipAmounts, string>;

type CalcForm = {
  periodStart: string;
  periodEnd: string;
  overtimeRate: string;
  overtimeHours: string;
  overtimeMinutes: string;
  absentDays: string;
  advanceDate: string;
};

const AMOUNT_KEYS = Object.keys(EMPTY_PAYSLIP_AMOUNTS) as (keyof PayslipAmounts)[];

const EARNINGS: { key: keyof PayslipAmounts; label: string }[] = [
  { key: 'basicSalary', label: 'Basic salary' },
  { key: 'houseRentAllowance', label: 'House rent allowance' },
  { key: 'medicalAllowance', label: 'Medical allowance' },
  { key: 'transportAllowance', label: 'Transport allowance' },
  { key: 'otherAllowance', label: 'Other allowance' },
  { key: 'overtime', label: 'Overtime' },
  { key: 'bonus', label: 'Bonus' },
];

const DEDUCTIONS: { key: keyof PayslipAmounts; label: string }[] = [
  { key: 'eobi', label: 'EOBI / social security' },
  { key: 'otherDeduction', label: 'Other deduction' },
];

const blankForm = (): AmountForm => {
  const form = {} as AmountForm;
  for (const key of AMOUNT_KEYS) form[key] = '';
  return form;
};

const formFromAmounts = (amounts?: PayslipAmounts): AmountForm => {
  const form = {} as AmountForm;
  for (const key of AMOUNT_KEYS) {
    const value = amounts?.[key] ?? 0;
    form[key] = value ? String(value) : '';
  }
  return form;
};

/** 0 -> '' so the input shows a placeholder instead of "0". */
const moneyText = (value: number): string => (value ? String(value) : '');

/**
 * Saved slip -> editable form.
 *
 * Only the figures the recruiter actually typed are loaded back. The derived
 * ones are dropped so the live calculation rebuilds them from today's inputs:
 *
 *   absentDeduction  never typed (per day x absent days) - always rebuilt
 *   overtime         dropped when a per-hour amount produced it, so clearing the
 *                    per-hour amount cannot resurrect an old calculated value
 *
 * Without this, a saved slip kept feeding its own old absent deduction / overtime
 * back into the form and "Save" wrote the same stale figure again.
 */
const editableFormFromSlip = (slip: CompanyPayslip): AmountForm => {
  const next = formFromAmounts(slip.amounts);
  next.absentDeduction = '';
  if (slip.calc.overtimeRate > 0) next.overtime = '';
  return next;
};

const blankCalcForm = (periodStart = '', periodEnd = ''): CalcForm => ({
  periodStart,
  periodEnd,
  overtimeRate: '',
  overtimeHours: '',
  overtimeMinutes: '',
  absentDays: '',
  advanceDate: '',
});

const calcFormFromCalc = (calc?: PayslipCalc, payPeriod = ''): CalcForm => {
  const bounds = monthBounds(payPeriod);
  const form = blankCalcForm(calc?.periodStart || bounds.start, calc?.periodEnd || bounds.end);
  const numberText = (value?: number) => (value && value > 0 ? String(value) : '');
  form.overtimeRate = numberText(calc?.overtimeRate);
  form.overtimeHours = numberText(calc?.overtimeHours);
  form.overtimeMinutes = numberText(calc?.overtimeMinutes);
  form.absentDays = numberText(calc?.absentDays);
  form.advanceDate = calc?.advanceDate || '';
  return form;
};

export default function CompanyPayrollPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(true);
  const [companyName, setCompanyName] = useState('Company');
  const [employees, setEmployees] = useState<CompanyEmployee[]>([]);
  const [payslips, setPayslips] = useState<CompanyPayslip[]>([]);
  const [flags, setFlags] = useState<Flags>({ payroll: true, payslipSharing: true, employeeCv: true });
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [query, setQuery] = useState('');

  const [selectedId, setSelectedId] = useState('');
  const [payPeriod, setPayPeriod] = useState('');
  const [currency, setCurrency] = useState<string>('PKR');
  const [form, setForm] = useState<AmountForm>(blankForm);
  const [calcForm, setCalcForm] = useState<CalcForm>(() => blankCalcForm());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState<'' | 'save' | 'share'>('');

  // Phase 9 - the single company salary approver.
  const [approverName, setApproverName] = useState('');
  const [approverDesignation, setApproverDesignation] = useState('');
  const [savingApprover, setSavingApprover] = useState(false);
  const [deletingId, setDeletingId] = useState('');

  const loadEmployees = async () => {
    const res = await authedFetch('/api/company/employees');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your employees');
    const list: CompanyEmployee[] = Array.isArray(data.employees) ? data.employees : [];
    setEmployees(list);
    if (data.flags) setFlags(data.flags);
    if (data.company?.name) setCompanyName(data.company.name);
    setSelectedId((current) => current || list[0]?.id || '');
  };

  const loadPayslips = async () => {
    const res = await authedFetch('/api/company/payslips');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your salary slips');
    setPayslips(Array.isArray(data.payslips) ? data.payslips : []);
    if (data.flags) setFlags(data.flags);
    if (data.company?.name) setCompanyName(data.company.name);
    // Phase 9 - the approver is stored once per company.
    if (data.settings) {
      setApproverName(String(data.settings.approverName || ''));
      setApproverDesignation(String(data.settings.approverDesignation || ''));
    }
  };

  useEffect(() => {
    const guard = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const role = String(user?.user_metadata?.role || '').toLowerCase();
      if (!user || role !== 'company') {
        router.replace('/company');
        return;
      }
      setCompanyName(String(user.user_metadata?.company_name || 'Company'));
      // Month is resolved after mount: Next blocks `new Date()` while a client
      // component is being prerendered.
      setPayPeriod(currentPayPeriod());
      try {
        await Promise.all([loadEmployees(), loadPayslips()]);
      } catch (err: any) {
        setError(err?.message || 'Could not load your payroll data');
      } finally {
        setLoading(false);
        setChecking(false);
      }
    };
    void guard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.id === selectedId) || null,
    [employees, selectedId],
  );

  const savedSlip = useMemo(
    () => (selectedId && payPeriod ? findPayslip(payslips, selectedId, payPeriod) : undefined),
    [payslips, selectedId, payPeriod],
  );

  /** Salary appointed on the compliance roster - the source of truth for Basic. */
  const appointedSalary = selectedEmployee?.basicSalary || 0;
  const rosterCurrency = selectedEmployee?.salaryCurrency || '';
  const savedBasicSalary = savedSlip?.amounts.basicSalary || 0;

  /**
   * Identity of the record on the desk. The form is reloaded ONLY when this key
   * changes - a re-fetch of the employees / payslips lists (mount, Refresh, a
   * delete, a background reload) must never rewrite fields the recruiter typed
   * but has not saved yet. That was the "auto-save / refresh glitch": every
   * re-fetch produced new arrays, re-ran the loader and snapped the inputs back
   * to the old saved values.
   */
  const draftKey = [
    selectedId || '-',
    payPeriod || '-',
    savedSlip?.id || 'new',
    savedSlip?.updatedAt || '',
    appointedSalary,
    rosterCurrency,
  ].join('|');

  /**
   * Employee + month + appointed salary. When this changes the slip is opened
   * fresh, so Basic salary is taken from the roster again (a raise always lands).
   * A new saved version of the same slip does NOT reset an edited Basic salary.
   */
  const contextKey = `${selectedId || '-'}|${payPeriod || '-'}|${appointedSalary}`;
  const lastContext = useRef('');

  /**
   * Loads the saved slip (or the defaults for a fresh month) into the editor.
   *
   *   - Basic salary  <- salary appointed on the roster (latest value wins, an
   *                      old saved slip can never hide a raise)
   *   - everything else <- the saved slip, or blank for a month with no slip
   *
   * Derived figures are dropped by `editableFormFromSlip`, so nothing is
   * re-saved unless the recruiter presses Save.
   */
  useEffect(() => {
    if (!selectedId || !payPeriod) return;
    const contextChanged = lastContext.current !== contextKey;
    lastContext.current = contextKey;

    if (savedSlip) {
      const next = editableFormFromSlip(savedSlip);
      // The appointed salary overrides the stored one whenever the slip is
      // opened; a Basic salary typed while this slip was already open is kept
      // (that is a deliberate edit, e.g. a part month).
      if (appointedSalary > 0 && (contextChanged || !next.basicSalary)) {
        next.basicSalary = moneyText(appointedSalary);
      }
      setForm(next);
      setNotes(savedSlip.notes || '');
      setCurrency(savedSlip.currency || rosterCurrency || 'PKR');
      // Phase 9 - the saved date range / absent / advance reload too.
      setCalcForm(calcFormFromCalc(savedSlip.calc, payPeriod));
      return;
    }

    const next = blankForm();
    if (appointedSalary > 0) next.basicSalary = moneyText(appointedSalary);
    setForm(next);
    setNotes('');
    if (rosterCurrency) setCurrency(rosterCurrency);
    setCalcForm(calcFormFromCalc(undefined, payPeriod));
    // draftKey / contextKey carry every input this effect reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const logout = async () => {
    await supabase.auth.signOut();
    router.replace('/company');
  };

  /**
   * The saved slip still stores a different basic salary than the roster
   * appoints. The editor already shows the appointed salary, so the banner only
   * explains what will be written and offers the historic slip as an escape
   * hatch (previous months must not be rewritten by accident).
   */
  const salaryOutOfSync =
    Boolean(savedSlip) && appointedSalary > 0 && Math.abs(savedBasicSalary - appointedSalary) > 0.009;
  /** The Basic salary field already carries the appointed salary. */
  const basicFollowsAppointed =
    appointedSalary > 0 && Math.abs(money(form.basicSalary) - appointedSalary) < 0.01;

  const applyAppointedSalary = () => {
    if (!selectedEmployee || appointedSalary <= 0) return;
    setForm((current) => ({ ...current, basicSalary: moneyText(appointedSalary) }));
    setFlash(
      `Basic salary set to the appointed ${formatSalary(appointedSalary, selectedEmployee.salaryCurrency || currency)}. Press ${savedSlip ? 'Update slip' : 'Save slip'} to store it.`,
    );
  };

  /** Keeps the salary this slip was saved with (historic months). */
  const keepSavedSalary = () => {
    if (savedBasicSalary <= 0) return;
    setForm((current) => ({ ...current, basicSalary: moneyText(savedBasicSalary) }));
    setFlash(
      `Basic salary kept at the saved ${formatSalary(savedBasicSalary, savedSlip?.currency || currency)}. Saving now stores this slip as it is.`,
    );
  };

  const baseAmounts = useMemo(() => {
    const next = {} as PayslipAmounts;
    for (const key of AMOUNT_KEYS) next[key] = money(form[key]);
    return next;
  }, [form]);

  /** Days the basic salary is spread over (date range, else calendar month). */
  const salaryDays = useMemo(
    () => payPeriodDays(calcForm.periodStart, calcForm.periodEnd, payPeriod),
    [calcForm.periodStart, calcForm.periodEnd, payPeriod],
  );

  /**
   * Overtime - the per-hour amount is split into one minute and multiplied by
   * the time logged: (per hour / 60) x (hours x 60 + minutes). A blank per-hour
   * amount keeps the Overtime earning typed by hand and never invents a value.
   */
  const overtimeRate = money(calcForm.overtimeRate);
  const overtimeHours = money(calcForm.overtimeHours);
  const overtimeMinutes = Math.min(59, Math.max(0, Math.round(Number(calcForm.overtimeMinutes) || 0)));
  const overtimeIsAuto = overtimeRate > 0;
  const overtimePreview = useMemo(
    () => calcOvertimeAmount(overtimeRate, overtimeHours, overtimeMinutes),
    [overtimeRate, overtimeHours, overtimeMinutes],
  );

  /** Phase 9 - everything the server will recompute, derived live for preview. */
  const calc = useMemo<PayslipCalc>(() => {
    const perDaySalary = calcPerDaySalary(baseAmounts.basicSalary, salaryDays);
    return {
      periodStart: calcForm.periodStart,
      periodEnd: calcForm.periodEnd,
      overtimeRate,
      overtimeHours,
      overtimeMinutes,
      perDaySalary,
      absentDays: money(calcForm.absentDays),
      advanceDate: calcForm.advanceDate,
      approvedBy: approverName,
    };
  }, [calcForm, baseAmounts.basicSalary, salaryDays, approverName, overtimeRate, overtimeHours, overtimeMinutes]);

  // Absent deduction and overtime are derived; every other earning is typed.
  const amounts = useMemo(() => applyPayslipCalc(baseAmounts, calc), [baseAmounts, calc]);

  const totals = useMemo(() => computePayslipTotals(amounts), [amounts]);

  const absentPreview = useMemo(
    () => calcAbsentDeduction(calc.perDaySalary, calc.absentDays),
    [calc.perDaySalary, calc.absentDays],
  );

  const latest = useMemo(() => latestPayslipByEmployee(payslips), [payslips]);

  const sheet = useMemo(() => {
    if (!selectedEmployee || !payPeriod) return null;
    return payslipDraft(selectedEmployee, companyName, payPeriod, currency, amounts, totals, notes, {
      calc,
      isShared: savedSlip?.isShared,
    });
  }, [selectedEmployee, companyName, payPeriod, currency, amounts, totals, notes, calc, savedSlip?.isShared]);

  const visibleEmployees = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return employees;
    return employees.filter((employee) =>
      [employee.empId, employee.fullName, employee.email, employee.contact, employee.appliedField]
        .join(' ')
        .toLowerCase()
        .includes(search),
    );
  }, [employees, query]);

  const setAmount = (key: keyof PayslipAmounts, value: string) => {
    setForm((current) => ({ ...current, [key]: value.replace(/[^0-9.]/g, '') }));
  };

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([loadEmployees(), loadPayslips()]);
    } catch (err: any) {
      setError(err?.message || 'Could not refresh the payroll data');
    } finally {
      setLoading(false);
    }
  };

  /** Save (internal) or Save & share (employee dashboard). */
  const savePayslip = async (share: boolean) => {
    if (!selectedEmployee) {
      setError('Choose an employee first.');
      return;
    }
    if (!payPeriod) {
      setError('Choose the pay month first.');
      return;
    }
    if (share && !flags.payslipSharing) {
      setError('Payslip sharing is switched off by the CVNova admin, so slips stay internal.');
      return;
    }

    setSaving(share ? 'share' : 'save');
    setError('');
    setFlash('');
    try {
      const res = await authedFetch('/api/company/payslips', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          payPeriod,
          currency,
          notes,
          amounts,
          calc,
          share,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'payslip_sharing_disabled') {
          throw new Error('Payslip sharing is switched off by the CVNova admin.');
        }
        if (data.error === 'employee_account_missing') {
          throw new Error('This employee has no CVNova account yet, so the slip could not be shared.');
        }
        if (data.error === 'employee_not_found') {
          throw new Error('This employee is no longer on your roster. Refresh the page.');
        }
        if (data.error === 'invalid_pay_period') {
          throw new Error('Choose a valid pay month.');
        }
        throw new Error(data.error || 'Could not save the salary slip');
      }

      const saved = data.payslip as CompanyPayslip | undefined;
      if (saved) {
        setPayslips((current) =>
          [saved, ...current.filter((slip) => slip.id !== saved.id)].sort((a, b) =>
            a.payPeriod < b.payPeriod ? 1 : a.payPeriod > b.payPeriod ? -1 : 0,
          ),
        );
      }
      if (data.flags) setFlags(data.flags);
      setFlash(
        share
          ? `${selectedEmployee.fullName}'s ${formatPayPeriod(payPeriod)} slip was saved and shared to their dashboard.`
          : `${selectedEmployee.fullName}'s ${formatPayPeriod(payPeriod)} slip was saved.`,
      );
    } catch (err: any) {
      setError(err?.message || 'Could not save the salary slip');
    } finally {
      setSaving('');
    }
  };

  /** Phase 9 - stores the single salary approver for the whole company. */
  const saveApprover = async () => {
    const name = approverName.trim();
    if (!name) {
      setError('Write the name of the person who approves the salary.');
      return;
    }
    setSavingApprover(true);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch('/api/company/payroll-settings', {
        method: 'PATCH',
        body: JSON.stringify({ approverName: name, approverDesignation }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error === 'approver_name_required'
            ? 'Write the name of the person who approves the salary.'
            : data.error || 'Could not save the salary approver',
        );
      }
      setApproverName(String(data.settings?.approverName || name));
      setApproverDesignation(String(data.settings?.approverDesignation || ''));
      setFlash('Salary approver saved. Every slip you print now shows this name above the signature line.');
    } catch (err: any) {
      setError(err?.message || 'Could not save the salary approver');
    } finally {
      setSavingApprover(false);
    }
  };

  const removePayslip = async (slip: CompanyPayslip) => {
    const confirmed = window.confirm(
      `Delete ${slip.employeeName}'s ${formatPayPeriod(slip.payPeriod)} salary slip?\n\n` +
        'If it was shared, it disappears from the employee dashboard too.',
    );
    if (!confirmed) return;

    setDeletingId(slip.id);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch(`/api/company/payslips?id=${encodeURIComponent(slip.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error === 'payslip_not_found'
            ? 'This slip was already deleted.'
            : data.error || 'Could not delete the slip',
        );
      }
      setPayslips((current) => current.filter((item) => item.id !== slip.id));
      setFlash(`${slip.employeeName}'s ${formatPayPeriod(slip.payPeriod)} slip was deleted.`);
    } catch (err: any) {
      setError(err?.message || 'Could not delete the slip');
    } finally {
      setDeletingId('');
    }
  };

  /** Loads a saved slip back into the editor (print / update / delete). */
  const openSlip = (slip: CompanyPayslip) => {
    setError('');
    setFlash('');
    setSelectedId(slip.employeeId);
    setPayPeriod(slip.payPeriod);
    setCurrency(slip.currency || 'PKR');
    setForm(editableFormFromSlip(slip));
    setCalcForm(calcFormFromCalc(slip.calc, slip.payPeriod));
    setNotes(slip.notes);
  };

  const print = () => {
    if (!sheet) {
      setError('Choose an employee and a pay month first.');
      return;
    }
    printPayslip();
  };

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B1120]">
        <Loader2 className="animate-spin text-blue-500" size={48} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 font-sans">
      <nav className="sticky top-0 z-40 border-b border-gray-200 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-gradient-to-tr from-blue-500 to-purple-600 p-2">
              <Building2 className="text-white" size={18} />
            </div>
            <div>
              <p className="truncate text-sm font-extrabold text-gray-900">{companyName}</p>
              <p className="text-[11px] text-gray-500">Company portal</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/company/dashboard" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
              Dashboard
            </Link>
            <Link href="/company/employees" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
              Our employees
            </Link>
            <Link href="/company/expenses" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
              Expenses
            </Link>
            <Link href="/company/billing" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
              Billing
            </Link>
            <button
              onClick={logout}
              className="flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:text-red-700"
            >
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-6xl px-4 py-6">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-gray-900 sm:text-3xl">Payroll &amp; salary slips</h1>
            <p className="mt-1 text-sm text-gray-500">
              Pick an employee from your compliance roster, fill the salary parts and generate a printable slip in
              seconds. Share it to send it to the employee&apos;s own dashboard.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/company/employees"
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
            >
              <Users size={14} /> Our employees
            </Link>
            <Link
              href="/company/expenses"
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
            >
              <Receipt size={14} /> Expenses report
            </Link>
            <button
              type="button"
              onClick={() => void refresh()}
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </header>

        {!flags.payroll ? (
          <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
            <ShieldCheck size={18} className="mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-bold">Payroll is switched off</p>
              <p className="mt-1 text-xs leading-relaxed">
                The CVNova admin turned the company payroll module off. Saved salary slips stay stored, but they cannot
                be opened, printed or shared until payroll is enabled again.
              </p>
            </div>
          </div>
        ) : (
          <>
            {flash ? (
              <div className="mb-4 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
                <BadgeCheck size={18} className="mt-0.5 shrink-0 text-emerald-600" />
                <p className="text-xs font-semibold">{flash}</p>
              </div>
            ) : null}

            {error ? (
              <div className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <p>{error}</p>
              </div>
            ) : null}

            <div className="mb-4 rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserCheck className="text-blue-600" size={19} />
                  <h2 className="text-lg font-bold text-gray-900">Salary approver</h2>
                </div>
                <p className="text-[11px] text-gray-500">
                  Written once for the whole company · printed above “Signature and stamp by authorized person/entity”
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1.4fr_auto] sm:items-end">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-gray-500">
                    Concern person who approves the salary
                  </span>
                  <input
                    value={approverName}
                    onChange={(event) => setApproverName(event.target.value)}
                    maxLength={120}
                    placeholder="e.g. Fatima Malik"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-gray-500">
                    Designation (optional)
                  </span>
                  <input
                    value={approverDesignation}
                    onChange={(event) => setApproverDesignation(event.target.value)}
                    maxLength={120}
                    placeholder="e.g. HR Manager"
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void saveApprover()}
                  disabled={savingApprover}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-gray-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-black disabled:opacity-50"
                >
                  {savingApprover ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Save approver
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <div className="flex items-center gap-2">
                  <Wallet className="text-blue-600" size={19} />
                  <h2 className="text-lg font-bold text-gray-900">Salary slip</h2>
                </div>
                {savedSlip ? (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                    Saved for {formatPayPeriod(savedSlip.payPeriod)}
                    {savedSlip.isShared ? ' · shared' : ''}
                  </span>
                ) : (
                  <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[10px] font-bold text-gray-500">
                    Not saved yet
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-gray-500">Employee</span>
                  <select
                    value={selectedId}
                    onChange={(event) => setSelectedId(event.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {employees.length === 0 ? <option value="">No employees yet</option> : null}
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.empId ? `${employee.empId} · ` : ''}
                        {employee.fullName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-gray-500">Pay month</span>
                  <input
                    type="month"
                    value={payPeriod}
                    onChange={(event) => setPayPeriod(event.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-gray-500">Currency</span>
                  <select
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {PAYSLIP_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Where the numbers came from - answers "why is this filled by itself?". */}
              <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
                {savedSlip
                  ? `Editing the saved slip for ${formatPayPeriod(payPeriod)}: the figures below were loaded from it. Basic salary follows the salary appointed on your roster. Nothing is written back until you press Update slip.`
                  : 'No slip is saved for this month yet, so Basic salary is pre-filled from the salary appointed on the roster. Allowances and overtime stay blank until you type them.'}
              </p>

              {salaryOutOfSync ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="text-[11px] font-semibold text-amber-900">
                    {basicFollowsAppointed ? (
                      <>
                        Basic salary follows the salary appointed on the roster:{' '}
                        {formatSalary(appointedSalary, selectedEmployee?.salaryCurrency || currency)}. This saved slip
                        stored {formatSalary(savedBasicSalary, savedSlip?.currency || currency)} - press Update slip to
                        store the appointed salary.
                      </>
                    ) : (
                      <>
                        The salary appointed on the roster is{' '}
                        {formatSalary(appointedSalary, selectedEmployee?.salaryCurrency || currency)}, but this slip uses{' '}
                        {formatSalary(savedBasicSalary, savedSlip?.currency || currency)}.
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={basicFollowsAppointed ? keepSavedSalary : applyAppointedSalary}
                    className={
                      basicFollowsAppointed
                        ? 'rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-800 transition hover:bg-amber-100'
                        : 'rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-amber-700'
                    }
                  >
                    {basicFollowsAppointed
                      ? `Keep saved ${formatSalary(savedBasicSalary, savedSlip?.currency || currency)}`
                      : 'Use appointed salary'}
                  </button>
                </div>
              ) : null}

              {/* Phase 9 - salary date range, absent days and advance salary. */}
              <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50/70 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <CalendarDays size={14} className="text-blue-600" />
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-gray-600">
                      Date range · absences · advance
                    </p>
                  </div>
                  <p className="text-[10px] font-semibold text-gray-500">
                    {salaryDays} salary days · per day {formatSalary(calc.perDaySalary, currency)}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">From</span>
                    <input
                      type="date"
                      value={calcForm.periodStart}
                      onChange={(event) => setCalcForm((current) => ({ ...current, periodStart: event.target.value }))}
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">To</span>
                    <input
                      type="date"
                      value={calcForm.periodEnd}
                      onChange={(event) => setCalcForm((current) => ({ ...current, periodEnd: event.target.value }))}
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">Absent days</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={calcForm.absentDays}
                      onChange={(event) =>
                        setCalcForm((current) => ({
                          ...current,
                          absentDays: event.target.value.replace(/[^0-9.]/g, ''),
                        }))
                      }
                      placeholder="0"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
                      Advance salary
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={form.advanceSalary}
                      onChange={(event) => setAmount('advanceSalary', event.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
                      Advance paid on
                    </span>
                    <input
                      type="date"
                      value={calcForm.advanceDate}
                      onChange={(event) => setCalcForm((current) => ({ ...current, advanceDate: event.target.value }))}
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-semibold text-gray-500">
                  <span>
                    Absent auto: <b className="text-red-600">{formatSalary(absentPreview, currency)}</b>
                    {calc.absentDays > 0 ? (
                      <span className="text-gray-400">
                        {' '}
                        ({calc.absentDays} day{calc.absentDays === 1 ? '' : 's'} ×{' '}
                        {formatSalary(calc.perDaySalary, currency)})
                      </span>
                    ) : null}
                  </span>
                  <span className="text-gray-400">
                    Overtime: type the per-hour amount below and it is worked out for you.
                  </span>
                </div>
              </div>

              {/* Overtime - per hour amount, hours and minutes. */}
              <div className="mt-3 rounded-xl border border-amber-100 bg-amber-50/40 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Clock size={14} className="text-amber-600" />
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-gray-600">
                      Overtime · per hour · hours · minutes
                    </p>
                  </div>
                  <p className="text-[10px] font-semibold text-gray-600">
                    {overtimeIsAuto
                      ? `${formatSalary(overtimeRate, currency)} ÷ 60 × ${Math.round(
                          overtimeHours * 60 + overtimeMinutes,
                        )} min = ${formatSalary(overtimePreview, currency)}`
                      : 'Type a per-hour amount to work the overtime out automatically'}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
                      Overtime per hour
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={calcForm.overtimeRate}
                      onChange={(event) =>
                        setCalcForm((current) => ({
                          ...current,
                          overtimeRate: event.target.value.replace(/[^0-9.]/g, ''),
                        }))
                      }
                      placeholder="0"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
                      Overtime hours
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={calcForm.overtimeHours}
                      onChange={(event) =>
                        setCalcForm((current) => ({
                          ...current,
                          overtimeHours: event.target.value.replace(/[^0-9.]/g, ''),
                        }))
                      }
                      placeholder="0"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-gray-500">
                      Overtime minutes
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={calcForm.overtimeMinutes}
                      onChange={(event) => {
                        const digits = event.target.value.replace(/[^0-9]/g, '');
                        setCalcForm((current) => ({
                          ...current,
                          overtimeMinutes: digits ? String(Math.min(59, Number(digits))) : '',
                        }));
                      }}
                      placeholder="0"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </label>
                </div>
                <p className="mt-2 text-[10px] font-medium leading-relaxed text-gray-500">
                  Amount = per hour ÷ 60 × total minutes (hours × 60 + minutes). Example: {formatSalary(500, currency)} per
                  hour with 1 h 30 m = {formatSalary(750, currency)}. Leave the per-hour amount empty to type the overtime
                  amount by hand under Earnings.
                </p>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <p className="mb-2 border-b border-gray-100 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                    Earnings
                  </p>
                  <div className="space-y-1.5">
                    {EARNINGS.map((field) => {
                      // A typed per-hour overtime amount owns the Overtime earning.
                      const autoOvertime = field.key === 'overtime' && overtimeIsAuto;
                      return (
                        <div key={field.key} className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-gray-600">
                            {field.label}
                            {autoOvertime ? (
                              <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-700">
                                auto
                              </span>
                            ) : null}
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={autoOvertime ? moneyText(amounts.overtime) : form[field.key]}
                            onChange={(event) => setAmount(field.key, event.target.value)}
                            placeholder="0"
                            readOnly={autoOvertime}
                            title={
                              autoOvertime
                                ? 'Worked out from the overtime per-hour amount, hours and minutes'
                                : undefined
                            }
                            className={`w-28 rounded-lg border px-2 py-1.5 text-right text-sm tabular-nums outline-none focus:ring-2 ${
                              autoOvertime
                                ? 'border-amber-200 bg-amber-50 font-semibold text-amber-800 focus:ring-amber-500'
                                : 'border-gray-200 focus:ring-blue-500'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <p className="mb-2 border-b border-gray-100 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-red-600">
                    Deductions
                  </p>
                  <div className="space-y-1.5">
                    {DEDUCTIONS.map((field) => (
                      <div key={field.key} className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-600">{field.label}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={form[field.key]}
                          onChange={(event) => setAmount(field.key, event.target.value)}
                          placeholder="0"
                          className="w-28 rounded-lg border border-gray-200 px-2 py-1.5 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-red-50 px-2 py-1.5">
                      <span className="text-xs font-bold text-red-700">
                        Absent deduction (auto{calc.absentDays > 0 ? ` · ${calc.absentDays} day${calc.absentDays === 1 ? '' : 's'}` : ''})
                      </span>
                      <span className="text-sm font-extrabold tabular-nums text-red-700">
                        {formatSalary(amounts.absentDeduction, currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-red-50 px-2 py-1.5">
                      <span className="text-xs font-bold text-red-700">Advance salary</span>
                      <span className="text-sm font-extrabold tabular-nums text-red-700">
                        {formatSalary(amounts.advanceSalary, currency)}
                      </span>
                    </div>
                  </div>
                  <label className="mt-3 block">
                    <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
                      Notes (shown on the slip)
                    </span>
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      rows={2}
                      maxLength={500}
                      placeholder="Optional: paid via bank transfer, arrears, etc."
                      className="w-full resize-y rounded-lg border border-gray-200 px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 rounded-xl bg-gray-50 p-3 sm:grid-cols-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Gross salary</p>
                  <p className="text-sm font-extrabold tabular-nums text-gray-900">
                    {formatSalary(totals.grossSalary, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Deductions</p>
                  <p className="text-sm font-extrabold tabular-nums text-red-600">
                    {formatSalary(totals.totalDeductions, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Net payable</p>
                  <p className="text-sm font-extrabold tabular-nums text-emerald-700">
                    {formatSalary(totals.netSalary, currency)}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void savePayslip(false)}
                  disabled={!!saving || !selectedEmployee}
                  className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  {savedSlip ? 'Update slip' : 'Save slip'}
                </button>
                <button
                  type="button"
                  onClick={() => void savePayslip(true)}
                  disabled={!!saving || !selectedEmployee}
                  title="Publish the slip to the employee's own dashboard"
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving === 'share' ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />}
                  Save &amp; share
                </button>
                <button
                  type="button"
                  onClick={print}
                  disabled={!sheet}
                  className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
                >
                  <Printer size={14} /> Print / PDF
                </button>
                {savedSlip ? (
                  <button
                    type="button"
                    onClick={() => void removePayslip(savedSlip)}
                    disabled={deletingId === savedSlip.id}
                    className="flex items-center gap-1.5 rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-xs font-bold text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                  >
                    {deletingId === savedSlip.id ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Trash2 size={14} />
                    )}
                    Delete
                  </button>
                ) : null}
              </div>

              {!flags.payslipSharing ? (
                <p className="mt-2 text-[11px] font-semibold text-amber-700">
                  Payslip sharing is switched off by the CVNova admin, so &quot;Save &amp; share&quot; will be rejected.
                </p>
              ) : (
                <p className="mt-2 text-[11px] text-gray-400">
                  &quot;Save&quot; keeps the slip inside your company. &quot;Save &amp; share&quot; also shows it under My
                  Payslips on the employee&apos;s dashboard.
                </p>
              )}
            </div>

            <div className="mt-5 rounded-2xl border border-gray-100 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4">
                <div className="flex items-center gap-2">
                  <Users className="text-blue-600" size={18} />
                  <h2 className="text-base font-bold text-gray-900">Employee payroll roster</h2>
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search name, Emp ID, field..."
                    className="w-56 rounded-lg border border-gray-200 py-1.5 pl-8 pr-3 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-left text-sm">
                  <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-3 font-bold">Emp ID</th>
                      <th className="px-4 py-3 font-bold">Joining date</th>
                      <th className="px-4 py-3 font-bold">Name</th>
                      <th className="px-4 py-3 font-bold">Contact</th>
                      <th className="px-4 py-3 font-bold">Applied field</th>
                      <th className="px-4 py-3 font-bold">Latest salary</th>
                      <th className="px-4 py-3 text-right font-bold">Payslip</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {loading && employees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-10 text-center">
                          <Loader2 className="mx-auto animate-spin text-blue-500" size={24} />
                        </td>
                      </tr>
                    ) : visibleEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-10 text-center">
                          <FileText className="mx-auto mb-2 text-gray-300" size={26} />
                          <p className="text-sm font-bold text-gray-700">
                            {employees.length === 0 ? 'No employees on your roster' : 'No employees match this search'}
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {employees.length === 0
                              ? 'Create an employee CV first - the roster fills up automatically.'
                              : 'Try another name, Emp ID or field.'}
                          </p>
                        </td>
                      </tr>
                    ) : (
                      visibleEmployees.map((employee) => {
                        const slip = latest.get(employee.id);
                        const selected = employee.id === selectedId;
                        return (
                          <tr
                            key={employee.id}
                            className={selected ? 'bg-blue-50/60' : 'transition hover:bg-gray-50'}
                          >
                            <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-gray-900">
                              {employee.empId || '—'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">
                              {formatJoinedOn(employee.joinedOn)}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-bold text-gray-900">{employee.fullName}</p>
                              <p className="mt-0.5 text-[11px] text-gray-500">{employee.email}</p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">
                              {employee.contact || '—'}
                            </td>
                            <td className="px-4 py-3 text-xs">
                              <span className="rounded-full bg-blue-50 px-2 py-0.5 font-bold text-blue-700">
                                {employee.appliedField || 'Not set'}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-xs">
                              {slip ? (
                                <>
                                  <p className="font-bold tabular-nums text-gray-900">
                                    {formatSalary(slip.netSalary, slip.currency)}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-gray-500">
                                    net · {formatPayPeriod(slip.payPeriod)}
                                    {slip.isShared ? ' · shared' : ''}
                                  </p>
                                </>
                              ) : (
                                <span className="text-gray-400">No slip yet</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedId(employee.id)}
                                className={
                                  selected
                                    ? 'rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white'
                                    : 'rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[11px] font-bold text-gray-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700'
                                }
                              >
                                {selected ? 'Editing' : slip ? 'Open slip' : 'Create slip'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-5 rounded-2xl border border-gray-100 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4">
                <div className="flex items-center gap-2">
                  <Printer className="text-blue-600" size={18} />
                  <h2 className="text-base font-bold text-gray-900">Print preview</h2>
                </div>
                <button
                  type="button"
                  onClick={print}
                  disabled={!sheet}
                  className="flex items-center gap-1.5 rounded-xl bg-gray-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-black disabled:opacity-50"
                >
                  <Printer size={14} /> Print / Save as PDF
                </button>
              </div>
              <div className="overflow-x-auto bg-gray-100 p-4">
                {sheet ? (
                  <div className="mx-auto w-full max-w-[760px] shadow-sm">
                    <PayslipSheet data={sheet} />
                  </div>
                ) : (
                  <div className="mx-auto max-w-[760px] bg-white p-10 text-center">
                    <FileText className="mx-auto mb-2 text-gray-300" size={26} />
                    <p className="text-sm font-bold text-gray-700">Nothing to preview yet</p>
                    <p className="mt-1 text-xs text-gray-500">Choose an employee and a pay month above.</p>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 rounded-2xl border border-gray-100 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4">
                <div className="flex items-center gap-2">
                  <FileText className="text-blue-600" size={18} />
                  <h2 className="text-base font-bold text-gray-900">Saved slips</h2>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-600">
                    {payslips.length}
                  </span>
                </div>
                <p className="text-[11px] text-gray-500">
                  {payslips.filter((slip) => slip.isShared).length} shared with employees
                </p>
              </div>
              {payslips.length === 0 ? (
                <div className="p-10 text-center">
                  <Wallet className="mx-auto mb-2 text-gray-300" size={26} />
                  <p className="text-sm font-bold text-gray-700">No salary slips saved yet</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Fill the salary parts above and hit &quot;Save slip&quot; to start the payroll history.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {payslips.map((slip) => (
                    <li
                      key={slip.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-gray-50"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-gray-900">{slip.employeeName}</p>
                          {slip.empId ? (
                            <span className="font-mono text-[10px] font-bold text-gray-400">{slip.empId}</span>
                          ) : null}
                          {slip.isShared ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-700">
                              shared
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-gray-500">
                          {formatPayPeriod(slip.payPeriod)} · {formatSalary(slip.netSalary, slip.currency)} net
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openSlip(slip)}
                          className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-gray-700 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => void removePayslip(slip)}
                          disabled={deletingId === slip.id}
                          className="rounded-lg border border-red-100 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                          title="Delete slip"
                        >
                          {deletingId === slip.id ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Trash2 size={13} />
                          )}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
