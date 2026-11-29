'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, TrendingUp, Trash2, X } from 'lucide-react';
import { authedFetch } from '@/lib/supabase';
import { todayDateOnly, type CompanyEmployee } from '@/lib/company-employees';
import {
  formatDateShort,
  formatSalary,
  incrementAmountFromPercent,
  incrementPercentFromAmount,
  money,
  type EmployeeIncrement,
} from '@/lib/payroll';

/**
 * Phase 9 - add a yearly (or ad-hoc) salary increment.
 *
 * "Appointed at basic salary" is the previous salary; the recruiter types
 * either the percentage or the amount and the other one follows. Saving
 * records the increment and updates the roster's basic salary, so the payslip
 * form picks the new salary up straight away. A mistaken increment can be
 * deleted, which restores the previous basic salary.
 */

const inputClass =
  'w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

export default function EmployeeIncrementModal({
  employee,
  increments,
  onClose,
  onSaved,
  onDeleted,
}: {
  employee: CompanyEmployee | null;
  increments: EmployeeIncrement[];
  onClose: () => void;
  onSaved?: (employee: CompanyEmployee, increment: EmployeeIncrement) => void;
  onDeleted?: (id: string, employee: CompanyEmployee | null) => void;
}) {
  const [effectiveDate, setEffectiveDate] = useState('');
  const [percent, setPercent] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!employee) return;
    setEffectiveDate(todayDateOnly());
    setPercent('');
    setAmount('');
    setNotes('');
    setError('');
    setDeletingId('');
  }, [employee]);

  const previousSalary = money(employee?.basicSalary);
  const currency = employee?.salaryCurrency || 'PKR';

  const history = useMemo(
    () =>
      (increments || [])
        .filter((row) => row.employeeId === employee?.id)
        .sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : a.effectiveDate > b.effectiveDate ? -1 : 0)),
    [increments, employee?.id],
  );

  const previewAmount = useMemo(() => {
    if (money(percent) > 0) return incrementAmountFromPercent(previousSalary, percent);
    return money(amount);
  }, [percent, amount, previousSalary]);

  const previewPercent = useMemo(() => {
    if (money(percent) > 0) return money(percent);
    return incrementPercentFromAmount(previousSalary, amount);
  }, [percent, amount, previousSalary]);

  const newSalary = Math.round((previousSalary + previewAmount) * 100) / 100;

  if (!employee) return null;

  const close = () => {
    if (saving) return;
    onClose();
  };

  /** Typing a % fills the amount, typing an amount fills the %. */
  const changePercent = (value: string) => {
    const clean = value.replace(/[^0-9.]/g, '');
    setPercent(clean);
    const derived = incrementAmountFromPercent(previousSalary, clean);
    setAmount(derived > 0 ? String(derived) : '');
  };

  const changeAmount = (value: string) => {
    const clean = value.replace(/[^0-9.]/g, '');
    setAmount(clean);
    const derived = incrementPercentFromAmount(previousSalary, clean);
    setPercent(derived > 0 ? String(derived) : '');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError('');

    if (previousSalary <= 0) {
      setError('Set the appointed basic salary first, then add the increment.');
      return;
    }
    if (previewAmount <= 0) {
      setError('Enter the increment percentage or the increment amount.');
      return;
    }

    setSaving(true);
    try {
      const res = await authedFetch('/api/company/increments', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: employee.id,
          effectiveDate,
          incrementPercent: previewPercent,
          incrementAmount: previewAmount,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'basic_salary_required') {
          throw new Error('Set the appointed basic salary first, then add the increment.');
        }
        if (data.error === 'increment_required') {
          throw new Error('Enter the increment percentage or the increment amount.');
        }
        if (data.error === 'invalid_effective_date') throw new Error('Choose a valid effective date.');
        if (data.error === 'employee_not_found') throw new Error('This employee is no longer on your roster.');
        throw new Error(data.error || 'Could not save the increment');
      }
      onSaved?.(data.employee as CompanyEmployee, data.increment as EmployeeIncrement);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save the increment');
    } finally {
      setSaving(false);
    }
  };

  const removeIncrement = async (increment: EmployeeIncrement) => {
    const confirmed = window.confirm(
      `Delete the ${formatDateShort(increment.effectiveDate)} increment for ${employee.fullName}?\n\n` +
        `The basic salary goes back to ${formatSalary(increment.previousSalary, currency)}.`,
    );
    if (!confirmed) return;

    setDeletingId(increment.id);
    setError('');
    try {
      const res = await authedFetch(`/api/company/increments?id=${encodeURIComponent(increment.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error === 'increment_not_found'
            ? 'This increment was already deleted.'
            : data.error || 'Could not delete the increment',
        );
      }
      onDeleted?.(increment.id, (data.employee as CompanyEmployee) || null);
    } catch (err: any) {
      setError(err?.message || 'Could not delete the increment');
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 bg-gradient-to-r from-emerald-600 to-blue-600 p-5 text-white">
          <div className="flex items-start gap-3">
            <TrendingUp size={22} className="mt-0.5 shrink-0" />
            <div>
              <h2 className="text-lg font-bold">Salary increment</h2>
              <p className="mt-1 text-xs text-emerald-50">
                {employee.fullName} · <span className="font-mono font-bold">{employee.empId || '-'}</span> · appointed at{' '}
                {formatSalary(previousSalary, currency)}
              </p>
            </div>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="text-white/80 transition hover:text-white">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-3 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-gray-600">Effective date</label>
              <input
                type="date"
                value={effectiveDate}
                onChange={(event) => setEffectiveDate(event.target.value)}
                required
                className={inputClass}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-gray-600">Increment (%)</label>
              <input
                type="text"
                inputMode="decimal"
                value={percent}
                onChange={(event) => changePercent(event.target.value)}
                placeholder="e.g. 10"
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-gray-600">Increment amount</label>
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(event) => changeAmount(event.target.value)}
              placeholder="e.g. 5000"
              className={inputClass}
            />
            <p className="mt-1 text-[11px] text-gray-400">
              Type the percentage or the amount - the other one is calculated automatically.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-emerald-900">
              <span>Previous {formatSalary(previousSalary, currency)}</span>
              <span>+ {formatSalary(previewAmount, currency)}</span>
              <span>= {formatSalary(newSalary, currency)}</span>
            </div>
            <p className="mt-1 text-[11px] font-semibold text-emerald-700">
              New basic salary · {previewPercent.toFixed(2)}% increment in {currency}
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-gray-600">Note (optional)</label>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={2}
              maxLength={300}
              placeholder="e.g. Annual appraisal 2026"
              className={`${inputClass} resize-y`}
            />
          </div>

          {error ? (
            <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</p>
          ) : null}

          <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={close}
              disabled={saving}
              className="rounded-xl px-4 py-2.5 text-sm font-bold text-gray-600 transition hover:bg-gray-100 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <TrendingUp size={16} />}
              Save increment
            </button>
          </div>
        </form>

        {history.length > 0 ? (
          <div className="border-t border-gray-100 p-5">
            <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-gray-500">
              Increment history
            </p>
            <ul className="divide-y divide-gray-100">
              {history.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-gray-900">
                      {formatDateShort(row.effectiveDate)} · {row.incrementPercent.toFixed(2)}% (+
                      {formatSalary(row.incrementAmount, currency)})
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {formatSalary(row.previousSalary, currency)} → <b>{formatSalary(row.newSalary, currency)}</b>
                      {row.notes ? ` · ${row.notes}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeIncrement(row)}
                    disabled={deletingId === row.id}
                    title="Delete this increment"
                    className="rounded-lg border border-red-100 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                  >
                    {deletingId === row.id ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
