import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPayrollSettings, resolveCompany } from '@/lib/company-server';
import {
  applyPayslipCalc,
  computePayslipTotals,
  mapCompanyPayslip,
  normalizePayslipAmounts,
  normalizePayslipCalc,
  PAYSLIP_CURRENCIES,
  PAYSLIP_PERIOD_RE,
} from '@/lib/payroll';

/**
 * Phase 8 / 9 - Company payroll.
 *
 * GET    lists every salary slip of the signed-in company (newest first) plus
 *        the company's salary approver and the admin switches.
 * POST   creates / updates one slip per employee + month. Totals are always
 *        recomputed on the server - including the Phase 9 overtime and absent
 *        deductions - so a crafted request cannot inflate a slip.
 *        `share: true` publishes it to the employee's own dashboard (gated by
 *        the admin's `enable_payslip_sharing` switch).
 * DELETE removes a slip (a shared slip disappears from the employee dashboard).
 *
 * The service role is used for every query: RLS on company_payslips is closed,
 * so no browser session can read another company's salary data.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Flags = { payroll: boolean; payslipSharing: boolean; employeeCv: boolean };

async function loadFlags(admin: SupabaseClient): Promise<Flags> {
  const { data } = await admin
    .from('app_settings')
    .select('show_company_payroll, enable_payslip_sharing, enable_employee_cv_view')
    .eq('id', 1)
    .maybeSingle();
  return {
    payroll: (data as any)?.show_company_payroll !== false,
    payslipSharing: (data as any)?.enable_payslip_sharing !== false,
    employeeCv: (data as any)?.enable_employee_cv_view !== false,
  };
}

export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const [{ data, error }, flags, settings] = await Promise.all([
      ctx.admin
        .from('company_payslips')
        .select('*')
        .eq('company_id', ctx.user.id)
        .order('pay_period', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500),
      loadFlags(ctx.admin),
      loadPayrollSettings(ctx.admin, ctx.user.id),
    ]);
    if (error) throw error;

    return NextResponse.json({
      payslips: (data || []).map(mapCompanyPayslip),
      flags,
      settings,
      company: { name: String(ctx.company.company_name || 'Company') },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payslips_load_failed' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const body = await req.json().catch(() => ({}));
    const employeeId = String(body.employeeId || '').trim();
    const payPeriod = String(body.payPeriod || '').trim();
    const share = body.share === true;

    if (!UUID_RE.test(employeeId)) {
      return NextResponse.json({ error: 'employee_required' }, { status: 400 });
    }
    if (!PAYSLIP_PERIOD_RE.test(payPeriod)) {
      return NextResponse.json({ error: 'invalid_pay_period' }, { status: 400 });
    }

    const flags = await loadFlags(ctx.admin);
    if (share && !flags.payslipSharing) {
      return NextResponse.json({ error: 'payslip_sharing_disabled' }, { status: 403 });
    }

    const { data: employee, error: employeeError } = await ctx.admin
      .from('company_employees')
      .select('*')
      .eq('id', employeeId)
      .eq('company_id', ctx.user.id)
      .maybeSingle();
    if (employeeError) throw employeeError;
    if (!employee) return NextResponse.json({ error: 'employee_not_found' }, { status: 404 });

    // Legacy roster rows can miss the linked account id: resolve it by email
    // before sharing, otherwise the slip would never reach the dashboard.
    let employeeUserId = employee.employee_user_id ? String(employee.employee_user_id) : null;
    if (!employeeUserId && employee.email) {
      const { data: profile } = await ctx.admin
        .from('user_profiles')
        .select('id')
        .ilike('email', String(employee.email))
        .maybeSingle();
      if (profile?.id) {
        employeeUserId = String(profile.id);
        await ctx.admin
          .from('company_employees')
          .update({ employee_user_id: employeeUserId })
          .eq('id', employee.id)
          .eq('company_id', ctx.user.id);
      }
    }

    if (share && !employeeUserId) {
      return NextResponse.json(
        { error: 'employee_account_missing', message: 'This employee has no CVNova account yet.' },
        { status: 422 },
      );
    }

    const amounts = normalizePayslipAmounts(body.amounts ?? body);
    // A blank basic salary falls back to the salary appointed on the roster,
    // so "Create slip" only needs the month for a normal employee.
    if (amounts.basicSalary <= 0) {
      const appointed = Number(employee.basic_salary) || 0;
      if (appointed > 0) amounts.basicSalary = Math.round(appointed * 100) / 100;
    }

    // Phase 9 - the approver comes from the company setting, never the client.
    const payrollSettings = await loadPayrollSettings(ctx.admin, ctx.user.id);
    const calc = normalizePayslipCalc(body.calc ?? body, payPeriod, {
      basicSalary: amounts.basicSalary,
      approvedBy: payrollSettings.approverName,
    });
    // Auto-calculations run again here so a crafted request cannot invent an
    // overtime amount or skip an absent-day deduction.
    const finalAmounts = applyPayslipCalc(amounts, calc);
    const totals = computePayslipTotals(finalAmounts);
    const requestedCurrency = String(body.currency || '').toUpperCase();
    const currency = (PAYSLIP_CURRENCIES as readonly string[]).includes(requestedCurrency)
      ? requestedCurrency
      : String(employee.salary_currency || 'PKR').toUpperCase() || 'PKR';
    const notes = String(body.notes || '').slice(0, 500).trim();

    const payload: Record<string, any> = {
      company_id: ctx.user.id,
      employee_id: employee.id,
      employee_user_id: employeeUserId,
      emp_id: String(employee.emp_id || ''),
      employee_name: String(employee.full_name || 'Employee'),
      employee_email: String(employee.email || ''),
      applied_field: String(employee.applied_field || ''),
      joined_on: employee.joined_on || null,
      pay_period: payPeriod,
      currency,
      basic_salary: finalAmounts.basicSalary,
      house_rent_allowance: finalAmounts.houseRentAllowance,
      medical_allowance: finalAmounts.medicalAllowance,
      transport_allowance: finalAmounts.transportAllowance,
      other_allowance: finalAmounts.otherAllowance,
      bonus: finalAmounts.bonus,
      overtime: finalAmounts.overtime,
      eobi: finalAmounts.eobi,
      absent_deduction: finalAmounts.absentDeduction,
      advance_salary: finalAmounts.advanceSalary,
      other_deduction: finalAmounts.otherDeduction,
      gross_salary: totals.grossSalary,
      total_deductions: totals.totalDeductions,
      net_salary: totals.netSalary,
      // Phase 9 calculation inputs / print extras.
      period_start: calc.periodStart || null,
      period_end: calc.periodEnd || null,
      overtime_hours: calc.overtimeHours,
      overtime_minutes: calc.overtimeMinutes,
      overtime_rate: calc.overtimeRate,
      per_day_salary: calc.perDaySalary,
      absent_days: calc.absentDays,
      advance_date: calc.advanceDate || null,
      approved_by: calc.approvedBy.slice(0, 120),
      notes,
      created_by: ctx.user.id,
    };
    if (share) {
      payload.is_shared = true;
      payload.shared_at = new Date().toISOString();
    }

    // Upsert on the (company, employee, month) unique constraint: saving the
    // same month twice updates the existing slip instead of duplicating it.
    const { data: saved, error: saveError } = await ctx.admin
      .from('company_payslips')
      .upsert(payload, { onConflict: 'company_id,employee_id,pay_period' })
      .select('*')
      .single();
    if (saveError) throw saveError;

    return NextResponse.json({ payslip: mapCompanyPayslip(saved), flags });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payslip_save_failed' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const id = new URL(req.url).searchParams.get('id') || '';
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'payslip_id_required' }, { status: 400 });

    const { data: deleted, error } = await ctx.admin
      .from('company_payslips')
      .delete()
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .select('id');
    if (error) throw error;
    if (!deleted || deleted.length === 0) {
      return NextResponse.json({ error: 'payslip_not_found' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, id });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payslip_delete_failed' }, { status: 500 });
  }
}
