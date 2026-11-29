import { NextResponse } from 'next/server';
import { loadPayrollSettings, resolveCompany } from '@/lib/company-server';

/**
 * Phase 9 - the company's single salary approver.
 *
 * GET   returns the saved approver (empty strings until it is set).
 * PATCH saves the name / designation once for the whole company; every salary
 *       slip saved afterwards snapshots it into `company_payslips.approved_by`.
 *
 * Service role only: RLS on company_payroll_settings is closed, so no browser
 * session can read or write another company's settings.
 */
export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const settings = await loadPayrollSettings(ctx.admin, ctx.user.id);
    return NextResponse.json({ settings });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payroll_settings_load_failed' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const body = await req.json().catch(() => ({} as any));
    const approverName = String(body?.approverName ?? body?.approver_name ?? '').trim().slice(0, 120);
    const approverDesignation = String(body?.approverDesignation ?? body?.approver_designation ?? '')
      .trim()
      .slice(0, 120);

    if (!approverName) {
      return NextResponse.json({ error: 'approver_name_required' }, { status: 400 });
    }

    const { error } = await ctx.admin.from('company_payroll_settings').upsert(
      {
        company_id: ctx.user.id,
        approver_name: approverName,
        approver_designation: approverDesignation,
      },
      { onConflict: 'company_id' },
    );
    if (error) throw error;

    return NextResponse.json({
      success: true,
      settings: { approverName, approverDesignation },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payroll_settings_save_failed' }, { status: 500 });
  }
}