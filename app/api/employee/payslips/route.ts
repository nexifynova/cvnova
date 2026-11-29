import { NextResponse } from 'next/server';
import { createAdminClient, getUserFromRequest } from '@/lib/supabase-admin';
import { mapCompanyPayslip } from '@/lib/payroll';

/**
 * Phase 8 - "My Payslips" on the candidate / employee dashboard.
 *
 * Read-only, and only slides the company explicitly shared with this account
 * (`is_shared = true`, `employee_user_id = caller`). The admin switch
 * `enable_payslip_sharing` closes the endpoint instantly.
 */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const admin = createAdminClient();
  try {
    const { data: settings } = await admin
      .from('app_settings')
      .select('enable_payslip_sharing')
      .eq('id', 1)
      .maybeSingle();

    if ((settings as any)?.enable_payslip_sharing === false) {
      return NextResponse.json({ payslips: [], enabled: false });
    }

    const { data, error } = await admin
      .from('company_payslips')
      .select('*')
      .eq('employee_user_id', user.id)
      .eq('is_shared', true)
      .order('pay_period', { ascending: false })
      .limit(200);
    if (error) throw error;

    const rows = data || [];
    const companyIds = Array.from(new Set(rows.map((row: any) => row.company_id).filter(Boolean)));
    let nameById = new Map<string, string>();
    if (companyIds.length > 0) {
      const { data: companies } = await admin
        .from('companies')
        .select('id, company_name')
        .in('id', companyIds as string[]);
      nameById = new Map(
        (companies || []).map((company: any) => [String(company.id), String(company.company_name || 'Company')]),
      );
    }

    return NextResponse.json({
      enabled: true,
      payslips: rows.map((row: any) => ({
        ...mapCompanyPayslip(row),
        companyName: nameById.get(String(row.company_id)) || 'Company',
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'payslips_load_failed' }, { status: 500 });
  }
}
