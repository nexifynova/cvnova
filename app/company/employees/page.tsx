'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  BadgeCheck,
  Briefcase,
  Building2,
  CalendarDays,
  Eye,
  FileText,
  Loader2,
  LogOut,
  Mail,
  Pencil,
  Phone,
  Plus,
  Receipt,
  Search,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { authedFetch, supabase } from '@/lib/supabase';
import type { CompanyAccess } from '@/lib/company-access';
import AtsBadge from '@/components/AtsBadge';
import CVTemplateRenderer from '@/components/cv/CVTemplateRenderer';
import EmployeeCreateModal from '@/components/company/EmployeeCreateModal';
import EmployeeEditModal from '@/components/company/EmployeeEditModal';
import EmployeeIncrementModal from '@/components/company/EmployeeIncrementModal';
import {
  EMPLOYEE_CREATE_LOCKED_MESSAGE,
  employeeFieldCounts,
  formatJoinedOn,
  type CompanyEmployee,
  type EmployeeFieldCount,
} from '@/lib/company-employees';
import {
  formatDateShort,
  formatSalary,
  incrementsByEmployee,
  money,
  type EmployeeIncrement,
} from '@/lib/payroll';

/**
 * Phase 3 - /company/employees ("Our Employees CVs")
 *
 * The company's own staff list: Emp ID, joining date, name, contact and the
 * applied field, with a field filter. Rows are written by
 * /api/company/employees, which also creates the employee's normal CVNova
 * account and emails the temporary password.
 */

type EmployeesResponse = {
  employees: CompanyEmployee[];
  fields: EmployeeFieldCount[];
  total: number;
  shown: number;
  access: CompanyAccess;
  company?: { name?: string };
  /** Phase 8 - admin feature switches (absent = enabled). */
  flags?: { payroll?: boolean; payslipSharing?: boolean; employeeCv?: boolean };
};

/** Shape of GET /api/company/employees/cv?id=... */
type EmployeeCvResponse = {
  document: {
    id: string;
    template: string;
    templateName: string;
    ats: any;
    createdAt: string;
    canContact: boolean;
    contact: any;
    fullData: any;
  };
  employee: { id: string; empId: string; fullName: string; appliedField: string; joinedOn: string };
};

export default function CompanyEmployeesPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [companyName, setCompanyName] = useState('Company');
  const [employees, setEmployees] = useState<CompanyEmployee[]>([]);
  const [fields, setFields] = useState<EmployeeFieldCount[]>([]);
  const [access, setAccess] = useState<CompanyAccess | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [fieldFilter, setFieldFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [flash, setFlash] = useState('');
  const [editing, setEditing] = useState<CompanyEmployee | null>(null);
  const [deletingId, setDeletingId] = useState('');
  const [flags, setFlags] = useState({ payroll: true, payslipSharing: true, employeeCv: true });
  // Phase 9 - appointed basic salary + increment history for the roster column.
  const [increments, setIncrements] = useState<EmployeeIncrement[]>([]);
  const [incrementEmployee, setIncrementEmployee] = useState<CompanyEmployee | null>(null);
  const [cvView, setCvView] = useState<{ employee: CompanyEmployee; doc: EmployeeCvResponse | null; error: string } | null>(
    null,
  );
  const [cvLoading, setCvLoading] = useState(false);

  const load = async (field = fieldFilter) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (field) params.set('field', field);
      const qs = params.toString();
      const res = await authedFetch(`/api/company/employees${qs ? `?${qs}` : ''}`);
      const data = (await res.json()) as EmployeesResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not load your employees');
      setEmployees(Array.isArray(data.employees) ? data.employees : []);
      setFields(Array.isArray(data.fields) ? data.fields : []);
      setAccess(data.access || null);
      if (data.flags) {
        setFlags({
          payroll: data.flags.payroll !== false,
          payslipSharing: data.flags.payslipSharing !== false,
          employeeCv: data.flags.employeeCv !== false,
        });
      }
      if (data.company?.name) setCompanyName(data.company.name);

      // Phase 9 - the increment history drives the salary breakdown column.
      try {
        const incrementRes = await authedFetch('/api/company/increments');
        if (incrementRes.ok) {
          const incrementData = await incrementRes.json();
          if (Array.isArray(incrementData.increments)) setIncrements(incrementData.increments);
        }
      } catch {
        /* increments table not migrated yet - the salary column still renders */
      }
      setError('');
    } catch (err: any) {
      setError(err.message || 'Could not load your employees');
    } finally {
      setLoading(false);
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
      setChecking(false);
      await load('');
    };
    void guard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const logout = async () => {
    await supabase.auth.signOut();
    router.replace('/company');
  };

  const changeField = async (next: string) => {
    setFieldFilter(next);
    await load(next);
  };

  /**
   * Phase 5 - remove a roster row. The confirm text makes it explicit that the
   * employee's own CVNova account survives, because the CVs belong to them.
   */
  const removeEmployee = async (employee: CompanyEmployee) => {
    const confirmed = window.confirm(
      `Remove ${employee.fullName} (${employee.empId || 'no Emp ID'}) from your roster?\n\n` +
        'Their CVNova account and CVs stay active - only this company roster row is deleted.',
    );
    if (!confirmed) return;

    setDeletingId(employee.id);
    setError('');
    setFlash('');
    try {
      const res = await authedFetch(`/api/company/employees?id=${encodeURIComponent(employee.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'employee_not_found') throw new Error('This employee is no longer on your roster.');
        if (data.error === 'company_account_disabled') {
          throw new Error('This company account has been disabled by the CVNova team.');
        }
        throw new Error(data.error || 'Could not remove the employee');
      }
      setEmployees((current) => current.filter((item) => item.id !== employee.id));
      setFlash(data.message || `${employee.fullName} was removed from your roster.`);
      await load();
    } catch (err: any) {
      setError(err.message || 'Could not remove the employee');
    } finally {
      setDeletingId('');
    }
  };

  /**
   * Phase 8 - "View CV": opens the employee's latest saved CV in a modal.
   * The API is gated on the admin switch and on the roster row having a linked
   * CVNova account, so both failures are translated to plain language here.
   */
  const openCv = async (employee: CompanyEmployee) => {
    setError('');
    setFlash('');

    if (!flags.employeeCv) {
      setError('Viewing employee CVs is switched off by the CVNova admin.');
      return;
    }
    if (!employee.employeeUserId) {
      setError(
        `${employee.fullName} has no CVNova account linked to this roster row yet, so there is no CV to open. ` +
          'Edit the employee and link their account, then try again.',
      );
      return;
    }

    setCvLoading(true);
    setCvView({ employee, doc: null, error: '' });
    try {
      const res = await authedFetch(`/api/company/employees/cv?id=${encodeURIComponent(employee.id)}`);
      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'employee_cv_view_disabled') {
          throw new Error('Viewing employee CVs is switched off by the CVNova admin.');
        }
        if (data.error === 'employee_account_missing') {
          throw new Error(`${employee.fullName} has no CVNova account linked to this roster row yet.`);
        }
        if (data.error === 'employee_cv_missing') {
          throw new Error(`${employee.fullName} has not saved a CV on their dashboard yet.`);
        }
        if (data.error === 'employee_not_found') {
          throw new Error('This employee is no longer on your roster. Refresh the page.');
        }
        throw new Error(data.error || 'Could not open the CV');
      }
      setCvView({ employee, doc: data as EmployeeCvResponse, error: '' });
    } catch (err: any) {
      setCvView({ employee, doc: null, error: err?.message || 'Could not open the CV' });
    } finally {
      setCvLoading(false);
    }
  };

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return employees;
    return employees.filter((employee) =>
      [employee.empId, employee.fullName, employee.email, employee.contact, employee.appliedField]
        .join(' ')
        .toLowerCase()
        .includes(search),
    );
  }, [employees, query]);

  const fieldCount = useMemo(() => employeeFieldCounts(employees).length || fields.length, [employees, fields.length]);

  // Phase 9 - newest increment per employee, for "previous + increment = current".
  const incrementMap = useMemo(() => incrementsByEmployee(increments), [increments]);
  const latestIncrementFor = (employeeId: string) => incrementMap.get(employeeId)?.[0] || null;

  // Current month is resolved after mount: Next 16 blocks `new Date()` while
  // prerendering a client component.
  const [currentMonth, setCurrentMonth] = useState('');
  useEffect(() => {
    setCurrentMonth(new Date().toISOString().slice(0, 7));
  }, []);

  const joinedThisMonth = useMemo(() => {
    if (!currentMonth) return 0;
    return employees.filter((employee) => employee.joinedOn.startsWith(currentMonth)).length;
  }, [employees, currentMonth]);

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
            {flags.payroll && (
              <Link href="/company/payroll" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
                Payroll
              </Link>
            )}
            {flags.payroll && (
              <Link href="/company/expenses" className="hidden text-xs font-bold text-gray-600 hover:text-blue-600 sm:block">
                Expenses
              </Link>
            )}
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
            <h1 className="text-2xl font-extrabold text-gray-900 sm:text-3xl">Our Employees CVs</h1>
            <p className="mt-1 text-sm text-gray-500">
              Every employee gets a normal CVNova account and their own dashboard, created by your company.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {flags.payroll ? (
              <Link
                href="/company/payroll"
                className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
              >
                <Wallet size={14} /> Payroll
              </Link>
            ) : null}
            {flags.payroll ? (
              <Link
                href="/company/expenses"
                className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
              >
                <Receipt size={14} /> Expenses
              </Link>
            ) : null}
            <Link
              href="/company/billing"
              className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 transition hover:bg-gray-50"
            >
              <Receipt size={14} /> Billing
            </Link>
            <button
              type="button"
              onClick={() => {
                setFlash('');
                setModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-blue-700"
            >
              <Plus size={14} /> Create employee CV
            </button>
          </div>
        </header>

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <Users size={13} /> Employees
            </p>
            <p className="mt-1 text-2xl font-extrabold text-gray-900">
              {loading && employees.length === 0 ? '—' : employees.length}
            </p>
          </div>
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <Briefcase size={13} /> Applied fields
            </p>
            <p className="mt-1 text-2xl font-extrabold text-gray-900">{fieldCount}</p>
          </div>
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <CalendarDays size={13} /> Joined this month
            </p>
            <p className="mt-1 text-2xl font-extrabold text-gray-900">{joinedThisMonth}</p>
          </div>
        </div>

        {access?.readOnly ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <div className="flex items-start gap-2">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              <p className="text-xs font-semibold">
                {EMPLOYEE_CREATE_LOCKED_MESSAGE} Your existing employee CVs stay readable.
              </p>
            </div>
            <Link
              href="/company/billing"
              className="rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-amber-700"
            >
              View plans
            </Link>
          </div>
        ) : null}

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

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, Emp ID, email, contact..."
              className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <select
            value={fieldFilter}
            onChange={(e) => void changeField(e.target.value)}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">All fields</option>
            {fields.map((field) => (
              <option key={field.name} value={field.name}>
                {field.name} ({field.count})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-600 transition hover:bg-gray-50"
          >
            Refresh
          </button>
          <span className="ml-auto text-[11px] font-semibold text-gray-500">
            {visible.length} of {employees.length} shown
          </span>
        </div>

        <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3 font-bold">Emp ID</th>
                  <th className="px-4 py-3 font-bold">Joining date</th>
                  <th className="px-4 py-3 font-bold">Name</th>
                  <th className="px-4 py-3 font-bold">Contact</th>
                  <th className="px-4 py-3 font-bold">Applied field</th>
                  <th className="px-4 py-3 font-bold">Appointed salary</th>
                  <th className="px-4 py-3 text-right font-bold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && visible.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-10 text-center">
                      <Loader2 className="mx-auto animate-spin text-blue-500" size={24} />
                    </td>
                  </tr>
                ) : visible.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-10 text-center">
                      <FileText className="mx-auto mb-2 text-gray-300" size={26} />
                      <p className="text-sm font-bold text-gray-700">
                        {employees.length === 0 ? 'No employees yet' : 'No employees match this filter'}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {employees.length === 0
                          ? 'Create your first employee CV and it will appear here with an Employee ID.'
                          : 'Try another field or clear the search box.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  visible.map((employee) => (
                    <tr key={employee.id} className="transition hover:bg-gray-50">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-gray-900">
                        {employee.empId}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">
                        {formatJoinedOn(employee.joinedOn)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-bold text-gray-900">{employee.fullName}</p>
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] text-gray-500">
                          <Mail size={10} /> {employee.email}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-gray-600">
                        {employee.contact ? (
                          <span className="flex items-center gap-1">
                            <Phone size={11} /> {employee.contact}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="rounded-full bg-blue-50 px-2 py-0.5 font-bold text-blue-700">
                          {employee.appliedField || 'Not set'}
                        </span>
                        {employee.inviteSentAt ? (
                          <p className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-emerald-600">
                            <BadgeCheck size={10} /> Invite sent
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {(() => {
                          const latest = latestIncrementFor(employee.id);
                          const currency = employee.salaryCurrency || 'PKR';
                          const basic = money(employee.basicSalary);
                          return (
                            <>
                              <p className="font-bold tabular-nums text-gray-900">
                                {basic > 0 ? formatSalary(basic, currency) : <span className="text-gray-400">Not set</span>}
                              </p>
                              {latest ? (
                                <p className="mt-0.5 text-[10px] text-gray-500">
                                  {formatSalary(latest.previousSalary, currency)} + {formatSalary(latest.incrementAmount, currency)} ={' '}
                                  <b className="text-emerald-700">current</b>
                                  <span className="block text-gray-400">
                                    {latest.incrementPercent.toFixed(2)}% from {formatDateShort(latest.effectiveDate)}
                                  </span>
                                </p>
                              ) : (
                                <p className="mt-0.5 text-[10px] text-gray-400">No increment yet</p>
                              )}
                            </>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openCv(employee)}
                            disabled={!flags.employeeCv}
                            title={
                              flags.employeeCv
                                ? `View ${employee.fullName}'s CV`
                                : 'Viewing employee CVs is switched off by the CVNova admin'
                            }
                            className="rounded-lg border border-gray-200 bg-white p-1.5 text-gray-600 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-40"
                          >
                            <Eye size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFlash('');
                              setError('');
                              setIncrementEmployee(employee);
                            }}
                            title={`Add a salary increment for ${employee.fullName}`}
                            className="rounded-lg border border-gray-200 bg-white p-1.5 text-gray-600 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700"
                          >
                            <TrendingUp size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFlash('');
                              setError('');
                              setEditing(employee);
                            }}
                            title={`Edit ${employee.fullName}`}
                            className="rounded-lg border border-gray-200 bg-white p-1.5 text-gray-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeEmployee(employee)}
                            disabled={deletingId === employee.id}
                            title={`Remove ${employee.fullName} from the roster`}
                            className="rounded-lg border border-red-100 bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                          >
                            {deletingId === employee.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-gray-400">
          Employees sign in at /login with the email and temporary password your company sent them. Their CVs, chats and
          subscriptions are theirs alone; the company only keeps this roster record.
        </p>
      </div>

      {cvView ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4">
          <div className="my-6 w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-gray-50 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Eye className="text-emerald-600" size={16} />
                <p className="font-bold text-gray-900">{cvView.employee.fullName}</p>
                {cvView.doc?.document?.ats ? <AtsBadge tier={cvView.doc.document.ats} size="xs" /> : null}
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                  {cvView.employee.appliedField || 'No field'}
                </span>
                <span className="font-mono text-[10px] font-bold text-gray-400">
                  {cvView.employee.empId || 'No Emp ID'}
                </span>
                {cvLoading ? <Loader2 size={14} className="animate-spin text-blue-600" /> : null}
              </div>
              <button
                type="button"
                onClick={() => setCvView(null)}
                className="rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-200"
                aria-label="Close CV"
              >
                <X size={20} />
              </button>
            </div>

            {cvView.error ? (
              <div className="m-5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <p>{cvView.error}</p>
              </div>
            ) : cvView.doc ? (
              <div className="max-h-[80vh] overflow-y-auto bg-gray-100 p-4">
                <p className="mx-auto mb-2 max-w-[210mm] text-[11px] text-gray-500">
                  {cvView.doc.document.templateName || 'CV'} ·{' '}
                  {cvView.doc.document.createdAt
                    ? `saved ${formatJoinedOn(String(cvView.doc.document.createdAt).slice(0, 10))}`
                    : 'saved CV'}
                </p>
                <div className="mx-auto max-w-[210mm] bg-white shadow">
                  <CVTemplateRenderer
                    template={cvView.doc.document.template}
                    formData={cvView.doc.document.fullData || {}}
                  />
                </div>
              </div>
            ) : (
              <div className="p-16 text-center">
                <Loader2 className="mx-auto animate-spin text-blue-500" size={26} />
                <p className="mt-3 text-xs font-semibold text-gray-500">Opening the CV...</p>
              </div>
            )}
          </div>
        </div>
      ) : null}

      <EmployeeCreateModal
        open={modalOpen}
        locked={!!access?.readOnly}
        onClose={() => setModalOpen(false)}
        onCreated={(employee) => {
          setFlash(`${employee.fullName} (${employee.empId}) was added to your employees.`);
          void load();
        }}
      />

      <EmployeeEditModal
        employee={editing}
        onClose={() => setEditing(null)}
        onSaved={(employee) => {
          setEditing(null);
          setEmployees((current) => current.map((item) => (item.id === employee.id ? employee : item)));
          setFlash(`${employee.fullName} (${employee.empId}) was updated.`);
          void load();
        }}
      />

      {/* Phase 9 - incremental salary with "previous + increment = current". */}
      <EmployeeIncrementModal
        employee={incrementEmployee}
        increments={increments}
        onClose={() => setIncrementEmployee(null)}
        onSaved={(employee, increment) => {
          setIncrementEmployee(null);
          setIncrements((current) => [increment, ...current.filter((row) => row.id !== increment.id)]);
          setEmployees((current) => current.map((item) => (item.id === employee.id ? employee : item)));
          setFlash(
            `${employee.fullName}'s salary is now ${formatSalary(employee.basicSalary, employee.salaryCurrency)} ` +
              `(${increment.incrementPercent.toFixed(2)}% increment from ${formatDateShort(increment.effectiveDate)}).`,
          );
          void load();
        }}
        onDeleted={(id, employee) => {
          setIncrements((current) => current.filter((row) => row.id !== id));
          if (employee) {
            setEmployees((current) => current.map((item) => (item.id === employee.id ? employee : item)));
            setFlash(`${employee.fullName}'s basic salary was restored to ${formatSalary(employee.basicSalary, employee.salaryCurrency)}.`);
          } else {
            setFlash('Increment deleted.');
          }
          void load();
        }}
      />
    </div>
  );
}
