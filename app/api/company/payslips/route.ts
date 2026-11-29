import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveCompany } from '@/lib/company-server';
import {
  computePayslipTotals,
  mapCompanyPayslip,
  normalizePayslipAmounts,
  PAYSLIP_CURRENCIES,
  PAYSLIP_PERIOD_RE,
} from '@/lib/payroll';

/**
 * Phase 8 - Company payroll.
 *
 * GET    lists every salary slip of the signed-in company (newest first).
 * POST   creates / updates one slip per employee + month. Totals are always
 *        recomputed on the server, so a crafted request cannot inflate a slip.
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
    const [{ data, error }, flags] = await Promise.all([
      ctx.admin
        .from('company_payslips')
        .select('*')
        .eq('company_id', ctx.user.id)
        .order('pay_period', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500),
      loadFlags(ctx.admin),
    ]);
    if (error) throw error;

    return NextResponse.json({
      payslips: (data || []).map(mapCompanyPayslip),
      flags,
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
    const totals = computePayslipTotals(amounts);
    const requestedCurrency = String(body.currency || '').toUpperCase();
    const currency = (PAYSLIP_CURRENCIES as readonly string[]).includes(requestedCurrency)
      ? requestedCurrency
      : 'PKR';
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
      basic_salary: amounts.basicSalary,
      house_rent_allowance: amounts.houseRentAllowance,
      medical_allowance: amounts.medicalAllowance,
      transport_allowance: amounts.transportAllowance,
      other_allowance: amounts.otherAllowance,
      bonus: amounts.bonus,
      overtime: amounts.overtime,
      eobi: amounts.eobi,
      absent_deduction: amounts.absentDeduction,
      other_deduction: amounts.otherDeduction,
      gross_salary: totals.grossSalary,
      total_deductions: totals.totalDeductions,
      net_salary: totals.netSalary,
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
