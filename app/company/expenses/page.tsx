'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CalendarDays,
  FileText,
  History,
  Loader2,
  LogOut,
  Minus,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { authedFetch, supabase } from '@/lib/supabase';
import {
  currentPayPeriod,
  formatDateRange,
  formatDateShort,
  formatMoney,
  formatPayPeriod,
  formatSalary,
  money,
  type CompanyOverhead,
  type CompanyOverheadAdjustment,
  type CompanyPayslip,
} from '@/lib/payroll';

/**
 * Phase 9 - /company/expenses
 *
 * "Company Paid Salary Records and Other Overheads".
 *
 * Every salary figure is pulled straight from the saved payslips of the chosen
 * month (nothing is typed twice), and the company adds its non-salary overheads
 * (electricity, rent, internet, ...) for the same month. The report prints the
 * salary records, the overhead list and the grand total.
 */

const currencyTotals = (rows: { currency: string; amount: number }[]) => {
  const grouped = new Map<string, number>();
  for (const row of rows) {
    const code = row.currency || 'PKR';
    grouped.set(code, Math.round(((grouped.get(code) || 0) + row.amount) * 100) / 100);
  }
  return Array.from(grouped.entries()).map(([currency, amount]) => ({ currency, amount }));
};

/** One line of the overhead audit trail (print friendly). */
const adjustmentLine = (event: CompanyOverheadAdjustment, currency: string): string => {
  const note = event.notes ? ` - ${event.notes}` : '';
  if (event.action === 'create') return `Added at ${formatSalary(event.amountAfter, currency)}${note}`;
  if (event.action === 'delete') return `Deleted - ${formatSalary(event.amountBefore, currency)} removed${note}`;
  if (event.action === 'restore') return `Restored at ${formatSalary(event.amountAfter, currency)}${note}`;
  const sign = event.delta >= 0 ? '+' : '-';
  return `${sign}${formatSalary(Math.abs(event.delta), currency)} - now ${formatSalary(event.amountAfter, currency)}${note}`;
};

export default function CompanyExpensesPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(true);
  const [companyName, setCompanyName] = useState('Company');
  const [period, setPeriod] = useState('');
  const [payslips, setPayslips] = useState<CompanyPayslip[]>([]);
  const [overheads, setOverheads] = useState<CompanyOverhead[]>([]);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');

  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');

  // Phase 10 - +/- correction with an audit note, plus soft delete / restore.
  const [adjustingId, setAdjustingId] = useState('');
  const [adjustSign, setAdjustSign] = useState<1 | -1>(1);
  const [adjustValue, setAdjustValue] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const loadPayslips = useCallback(async () => {
    const res = await authedFetch('/api/company/payslips');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your salary records');
    setPayslips(Array.isArray(data.payslips) ? data.payslips : []);
    if (data.company?.name) setCompanyName(data.company.name);
  }, []);

  const loadOverheads = useCallback(async (month: string) => {
    if (!month) return;
    const res = await authedFetch(`/api/company/overheads?period=${encodeURIComponent(month)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load your overheads');
    setOverheads(Array.isArray(data.overheads) ? data.overheads : []);
  }, []);

  useEffect(() => {
    const guard = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const role = String(user?.user_metadata?.role || '').toLowerCase();
      if (!user || role !== 'company') {
        router.replace('/company');
        return;
      }
      setCompanyName(String(user.user_metadata?.company_name || 'Company'));
      // The month is resolved after mount: Next blocks `new Date()` while a
      // client component is prerendered.
      const month = currentPayPeriod();
      setPeriod(month);
      try {
        await Promise.all([loadPayslips(), loadOverheads(month)]);
      } catch (err: any) {
        setError(err?.message || 'Could not load the report');
      } finally {
        setLoading(false);
        setChecking(false);
      }
    };
    void guard();
  }, [router, loadPayslips, loadOverheads]);

  const changePeriod = async (month: string) => {
    setPeriod(month);
    setError('');
    setFlash('');
    try {
      await loadOverheads(month);
    } catch (err: any) {
      setError(err?.message || 'Could not load the overheads for that month');
    }
  };

  const logout = async () => {
    await supabase.auth.signOut();
    router.replace('/company');
  };

  const monthSlips = useMemo(() => payslips.filter((slip) => slip.payPeriod === period), [payslips, period]);

  const salaryByCurrency = useMemo(
    () =>
      currencyTotals(
        monthSlips.map((slip) => ({
          currency: slip.currency,
          amount: slip.netSalary,
        })),
      ),
    [monthSlips],
  );

  const grossByCurrency = useMemo(
    () =>
      currencyTotals(
        monthSlips.map((slip) => ({
          currency: slip.currency,
          amount: slip.grossSalary,
        })),
      ),
    [monthSlips],
  );

  const deductionByCurrency = useMemo(
    () =>
      currencyTotals(
        monthSlips.map((slip) => ({
          currency: slip.currency,
          amount: slip.totalDeductions,
        })),
      ),
    [monthSlips],
  );

  const displayCurrency = monthSlips[0]?.currency || 'PKR';

  /** Deleted overheads stay listed for the audit trail but never count. */
  const activeOverheads = useMemo(() => overheads.filter((row) => !row.isDeleted), [overheads]);

  // Overheads carry no currency of their own: they follow the month's payroll.
  const overheadByCurrency = useMemo(
    () => currencyTotals(activeOverheads.map((row) => ({ currency: displayCurrency, amount: row.amount }))),
    [activeOverheads, displayCurrency],
  );

  const overheadTotal = useMemo(
    () => Math.round(activeOverheads.reduce((sum, row) => sum + money(row.amount), 0) * 100) / 100,
    [activeOverheads],
  );

  const salaryTotal = useMemo(
    () => salaryByCurrency.find((row) => row.currency === displayCurrency)?.amount || 0,
    [salaryByCurrency, displayCurrency],
  );

  const grandTotal = useMemo(() => Math.round((salaryTotal + overheadTotal) * 100) / 100, [salaryTotal, overheadTotal]);

  const addOverhead = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    setFlash('');
    if (label.trim().length < 2) {
      setError('Write what the overhead is (e.g. Electricity bill).');
      return;
    }
    if (money(amount) <= 0) {
      setError('Enter the overhead amount.');
      return;
    }

    setSaving(true);
    try {
      const res = await authedFetch('/api/company/overheads', {
        method: 'POST',
        body: JSON.stringify({ period, label: label.trim(), amount: money(amount), notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save the overhead');
      const saved = data.overhead as CompanyOverhead;
      setOverheads((current) => [saved, ...current]);
      setLabel('');
      setAmount('');
      setNotes('');
      setFlash(`${saved.label} added to ${formatPayPeriod(period)}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not save the overhead');
    } finally {
      setSaving(false);
    }
  };

  /** Swaps one overhead in place - the API returns the fresh audit trail. */
  const replaceOverhead = (row: CompanyOverhead) =>
    setOverheads((current) => current.map((item) => (item.id === row.id ? row : item)));

  const openAdjust = (row: CompanyOverhead, sign: 1 | -1) => {
    setAdjustingId(row.id);
    setAdjustSign(sign);
    setAdjustValue('');
    setAdjustNote('');
    setError('');
    setFlash('');
  };

  const closeAdjust = () => {
    setAdjustingId('');
    setAdjustValue('');
    setAdjustNote('');
  };

  /**
   * Phase 10 - "+ / -" correction. The API stores the signed delta together
   * with the amount before/after, so the report always shows how the figure
   * was reached instead of silently overwriting it.
   */
  const applyAdjustment = async (row: CompanyOverhead) => {
    if (adjusting) return;
    const value = money(adjustValue);
    if (value <= 0) {
      setError('Enter how much to add or subtract.');
      return;
    }
    const delta = adjustSign === 1 ? value : -value;
    if (Math.round((row.amount + delta) * 100) / 100 < 0) {
      setError(`You cannot subtract more than the current ${formatSalary(row.amount, displayCurrency)}.`);
      return;
    }

    setAdjusting(true);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch('/api/company/overheads', {
        method: 'PATCH',
        body: JSON.stringify({ id: row.id, delta, adjustNote: adjustNote.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'overhead_adjustment_too_large') {
          throw new Error(`You cannot subtract more than the current ${formatSalary(row.amount, displayCurrency)}.`);
        }
        throw new Error(data.error || 'Could not change the overhead amount');
      }
      const saved = data.overhead as CompanyOverhead;
      replaceOverhead(saved);
      closeAdjust();
      setFlash(
        `${saved.label}: ${delta > 0 ? 'added' : 'subtracted'} ${formatSalary(value, displayCurrency)}. ` +
          `New amount ${formatSalary(saved.amount, displayCurrency)}.`,
      );
    } catch (err: any) {
      setError(err?.message || 'Could not change the overhead amount');
    } finally {
      setAdjusting(false);
    }
  };

  const removeOverhead = async (row: CompanyOverhead) => {
    const confirmed = window.confirm(
      `Delete "${row.label}" (${formatSalary(row.amount, displayCurrency)})?\n\n` +
        'The entry stays in this report as deleted (PKR 0.00) so the audit trail is kept.',
    );
    if (!confirmed) return;
    setBusyId(row.id);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch(`/api/company/overheads?id=${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error === 'overhead_not_found'
            ? 'This overhead was already deleted.'
            : data.error || 'Could not delete the overhead',
        );
      }
      const saved = data.overhead as CompanyOverhead | undefined;
      if (saved) replaceOverhead(saved);
      setFlash(`${row.label} was deleted. It stays listed as PKR 0.00 with the audit trail.`);
      closeAdjust();
    } catch (err: any) {
      setError(err?.message || 'Could not delete the overhead');
    } finally {
      setBusyId('');
    }
  };

  /** Brings a deleted overhead back with the amount it had before. */
  const restoreOverhead = async (row: CompanyOverhead) => {
    setBusyId(row.id);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch('/api/company/overheads', {
        method: 'PATCH',
        body: JSON.stringify({ id: row.id, restore: true, adjustNote: 'Restored after deletion' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not restore the overhead');
      const saved = data.overhead as CompanyOverhead;
      replaceOverhead(saved);
      setFlash(`${saved.label} was restored at ${formatSalary(saved.amount, displayCurrency)}.`);
    } catch (err: any) {
      setError(err?.message || 'Could not restore the overhead');
    } finally {
      setBusyId('');
    }
  };

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([loadPayslips(), loadOverheads(period)]);
    } catch (err: any) {
      setError(err?.message || 'Could not refresh the report');
    } finally {
      setLoading(false);
    }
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
      <nav className="sticky top-0 z-40 border-b border-gray-200 bg-white px-4 py-4 print:hidden">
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
            <Link href="/company/payroll" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
              Payroll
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
            <h1 className="text-2xl font-extrabold text-gray-900 sm:text-3xl">
              Company paid salary records &amp; other overheads
            </h1>
            <p className="mt-1 text-sm text-gray-500">
              Salaries come straight from the saved payslips of the selected month. Add the non-salary overheads and the
              report totals everything automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <label className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
              <CalendarDays size={14} className="text-gray-400" />
              <input
                type="month"
                value={period}
                onChange={(event) => void changePeriod(event.target.value)}
                className="text-sm font-semibold outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void refresh()}
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded-xl bg-gray-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-black"
            >
              <Printer size={14} /> Print / PDF
            </button>
          </div>
        </header>

        {flash ? (
          <div className="mb-4 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 print:hidden">
            <BadgeCheck size={18} className="mt-0.5 shrink-0 text-emerald-600" />
            <p className="text-xs font-semibold">{flash}</p>
          </div>
        ) : null}

        {error ? (
          <div className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700 print:hidden">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <p>{error}</p>
          </div>
        ) : null}

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <Users size={13} /> Paid salaries · {formatPayPeriod(period)}
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-gray-900">
              {formatSalary(salaryTotal, displayCurrency)}
            </p>
            <p className="mt-0.5 text-[11px] text-gray-500">
              {monthSlips.length} employee{monthSlips.length === 1 ? '' : 's'} paid
            </p>
          </div>
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <Receipt size={13} /> Other overheads
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-gray-900">
              {formatSalary(overheadTotal, displayCurrency)}
            </p>
            <p className="mt-0.5 text-[11px] text-gray-500">
              {activeOverheads.length} item{activeOverheads.length === 1 ? '' : 's'} this month
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
              <Wallet size={13} /> Grand total
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-800">
              {formatSalary(grandTotal, displayCurrency)}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-700">Salaries + other overheads</p>
          </div>
        </div>

        <div className="mb-4 rounded-2xl border border-gray-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4">
            <div className="flex items-center gap-2">
              <Users className="text-blue-600" size={18} />
              <h2 className="text-base font-bold text-gray-900">Salary records · {formatPayPeriod(period)}</h2>
            </div>
            <p className="text-[11px] text-gray-500">Pulled automatically from the saved payslips</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3 font-bold">Emp ID</th>
                  <th className="px-4 py-3 font-bold">Employee</th>
                  <th className="px-4 py-3 font-bold">Salary dates</th>
                  <th className="px-4 py-3 text-right font-bold">Gross</th>
                  <th className="px-4 py-3 text-right font-bold">Deductions</th>
                  <th className="px-4 py-3 text-right font-bold">Paid (net)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && monthSlips.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center">
                      <Loader2 className="mx-auto animate-spin text-blue-500" size={24} />
                    </td>
                  </tr>
                ) : monthSlips.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center">
                      <FileText className="mx-auto mb-2 text-gray-300" size={26} />
                      <p className="text-sm font-bold text-gray-700">
                        No salary slip saved for {formatPayPeriod(period)}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        Create the slips in Payroll and they show up here with their totals.
                      </p>
                    </td>
                  </tr>
                ) : (
                  monthSlips.map((slip) => (
                    <tr key={slip.id} className="transition hover:bg-gray-50">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-gray-900">
                        {slip.empId || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-bold text-gray-900">{slip.employeeName}</p>
                        <p className="text-[11px] text-gray-500">{slip.appliedField || slip.employeeEmail}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">
                        {formatDateRange(slip.calc.periodStart, slip.calc.periodEnd) || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs tabular-nums text-gray-700">
                        {formatMoney(slip.grossSalary)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs tabular-nums text-red-600">
                        {formatMoney(slip.totalDeductions)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-sm font-extrabold tabular-nums text-gray-900">
                        {formatSalary(slip.netSalary, slip.currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {monthSlips.length > 0 ? (
                <tfoot className="bg-gray-50 text-sm">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 font-bold text-gray-700">
                      Total for {formatPayPeriod(period)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-gray-700">
                      {grossByCurrency.map((row) => formatMoney(row.amount)).join(' + ')}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-red-600">
                      {deductionByCurrency.map((row) => formatMoney(row.amount)).join(' + ')}
                    </td>
                    <td className="px-4 py-3 text-right font-extrabold tabular-nums text-gray-900">
                      {salaryByCurrency.map((row) => formatSalary(row.amount, row.currency)).join(' + ')}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>


        <div className="rounded-2xl border border-gray-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-4">
            <div className="flex items-center gap-2">
              <Receipt className="text-blue-600" size={18} />
              <h2 className="text-base font-bold text-gray-900">Other overheads · {formatPayPeriod(period)}</h2>
            </div>
            <p className="text-[11px] text-gray-500">
              Electricity, rent, internet, courier, ... · edit any row with <b>+</b> / <b>-</b>
            </p>
          </div>

          <form
            onSubmit={addOverhead}
            className="grid gap-2 border-b border-gray-100 p-4 sm:grid-cols-[1.4fr_0.8fr_1.4fr_auto] print:hidden"
          >
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              maxLength={120}
              placeholder="Overhead (e.g. Electricity bill)"
              className="rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ''))}
              inputMode="decimal"
              placeholder="Amount"
              className="rounded-xl border border-gray-200 px-3 py-2 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-blue-500"
            />
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={300}
              placeholder="Note (optional)"
              className="rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={saving}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add
            </button>
          </form>

          {overheads.length === 0 ? (
            <div className="p-10 text-center">
              <Receipt className="mx-auto mb-2 text-gray-300" size={26} />
              <p className="text-sm font-bold text-gray-700">No overhead added for {formatPayPeriod(period)}</p>
              <p className="mt-1 text-xs text-gray-500">
                Add the month&apos;s non-salary expenses above - they are added to the grand total.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {overheads.map((row) => {
                const busy = busyId === row.id;
                const isAdjusting = adjustingId === row.id;
                const adjustCount = row.adjustments.filter((event) => event.action === 'adjust').length;
                // Rows saved before Phase 10 fall back to the "added" line so the
                // trail is never empty.
                const trail: CompanyOverheadAdjustment[] =
                  row.adjustments.length > 0
                    ? row.adjustments
                    : [
                        {
                          id: `${row.id}-created`,
                          overheadId: row.id,
                          action: 'create',
                          delta: row.originalAmount,
                          amountBefore: 0,
                          amountAfter: row.originalAmount,
                          notes: '',
                          createdAt: row.createdAt,
                        },
                      ];
                return (
                  <li key={row.id} className={row.isDeleted ? 'bg-gray-50/70 px-4 py-3' : 'px-4 py-3'}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-bold ${
                            row.isDeleted ? 'text-gray-400 line-through' : 'text-gray-900'
                          }`}
                        >
                          {row.label}
                        </p>
                        {row.notes ? <p className="text-[11px] text-gray-500">{row.notes}</p> : null}
                        {row.isDeleted ? (
                          <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-600">
                            <Trash2 size={10} />
                            Deleted {formatDateShort(row.deletedAt) || 'just now'} ·{' '}
                            {formatSalary(row.deletedAmount, displayCurrency)} removed
                          </p>
                        ) : (
                          <p className="mt-1 text-[10px] font-semibold text-gray-400">
                            Started at {formatSalary(row.originalAmount, displayCurrency)}
                            {adjustCount > 0 ? ` · ${adjustCount} adjustment${adjustCount === 1 ? '' : 's'}` : ''}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span
                          className={`mr-1 text-sm font-extrabold tabular-nums ${
                            row.isDeleted ? 'text-gray-400' : 'text-gray-900'
                          }`}
                        >
                          {formatSalary(row.amount, displayCurrency)}
                        </span>
                        {row.isDeleted ? (
                          <button
                            type="button"
                            onClick={() => void restoreOverhead(row)}
                            disabled={busy}
                            title="Restore this overhead"
                            className="rounded-lg border border-gray-200 bg-white p-1.5 text-gray-600 transition hover:bg-gray-100 disabled:opacity-50 print:hidden"
                          >
                            {busy ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openAdjust(row, 1)}
                              disabled={busy}
                              title="Add to this overhead"
                              className="rounded-lg border border-emerald-100 bg-emerald-50 p-1.5 text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 print:hidden"
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openAdjust(row, -1)}
                              disabled={busy}
                              title="Subtract from this overhead"
                              className="rounded-lg border border-amber-100 bg-amber-50 p-1.5 text-amber-700 transition hover:bg-amber-100 disabled:opacity-50 print:hidden"
                            >
                              <Minus size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeOverhead(row)}
                              disabled={busy}
                              title="Delete overhead (kept as PKR 0.00 for the audit trail)"
                              className="rounded-lg border border-red-100 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-50 print:hidden"
                            >
                              {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Audit trail: added, every +/- and the deletion. */}
                    <div className="mt-1.5 space-y-0.5 border-l-2 border-gray-100 pl-2">
                      {trail.map((event) => (
                        <p key={event.id} className="flex items-start gap-1 text-[10px] font-medium text-gray-500">
                          <History size={10} className="mt-0.5 shrink-0 text-gray-400" />
                          <span>
                            {formatDateShort(event.createdAt) ? `${formatDateShort(event.createdAt)} · ` : ''}
                            {adjustmentLine(event, displayCurrency)}
                          </span>
                        </p>
                      ))}
                    </div>

                    {/* +/- panel */}
                    {isAdjusting ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 p-2 print:hidden">
                        <span
                          className={`rounded-lg px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide ${
                            adjustSign === 1 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {adjustSign === 1 ? 'Add (+)' : 'Subtract (-)'}
                        </span>
                        <input
                          value={adjustValue}
                          onChange={(event) => setAdjustValue(event.target.value.replace(/[^0-9.]/g, ''))}
                          inputMode="decimal"
                          placeholder="Amount"
                          className="w-24 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <input
                          value={adjustNote}
                          onChange={(event) => setAdjustNote(event.target.value)}
                          maxLength={300}
                          placeholder="Reason (optional)"
                          className="min-w-[10rem] flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => void applyAdjustment(row)}
                          disabled={adjusting}
                          className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold text-white transition disabled:opacity-50 ${
                            adjustSign === 1 ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-600 hover:bg-amber-700'
                          }`}
                        >
                          {adjusting ? <Loader2 size={12} className="animate-spin" /> : null}
                          {adjustSign === 1 ? 'Apply +' : 'Apply -'}
                        </button>
                        <button
                          type="button"
                          onClick={closeAdjust}
                          className="rounded-lg px-2 py-1.5 text-xs font-bold text-gray-500 hover:text-gray-700"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 bg-gray-50 px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-gray-500">Overheads total</p>
            <p className="text-sm font-extrabold tabular-nums text-gray-900">
              {overheadByCurrency.map((row) => formatSalary(row.amount, row.currency)).join(' + ')}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-gray-900 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-gray-500">
                Company paid salary records and other overheads
              </p>
              <p className="mt-0.5 text-[11px] text-gray-500">
                {formatPayPeriod(period)} · {monthSlips.length} salary record{monthSlips.length === 1 ? '' : 's'} ·{' '}
                {activeOverheads.length} overhead{activeOverheads.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Grand total</p>
              <p className="text-xl font-extrabold tabular-nums text-gray-900">
                {formatSalary(grandTotal, displayCurrency)}
              </p>
            </div>
          </div>
          <p className="mt-2 border-t border-dashed border-gray-200 pt-2 text-[11px] text-gray-500">
            Salaries {formatSalary(salaryTotal, displayCurrency)} + overheads{' '}
            {formatSalary(overheadTotal, displayCurrency)} = {formatSalary(grandTotal, displayCurrency)}
          </p>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-gray-400">
          Salary figures are read from the saved payslips, so a correction made in Payroll (overtime, absent days,
          advance salary) is reflected here immediately. Overheads are stored per month and never touch the payslips.
          Every <b>+</b> / <b>-</b> is stored with its date and reason, and a deleted overhead stays listed as PKR 0.00
          with the date and amount that were removed, so the month&apos;s audit trail is never lost.
        </p>
      </div>
    </div>
  );
}

