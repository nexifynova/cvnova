import { NextResponse } from 'next/server';
import { createAdminClient, getUserFromRequest, isCompanyUser } from '@/lib/supabase-admin';

/**
 * Registered companies listed in the candidate dashboard "Listed Companies"
 * box. Rows are served through the service role because `companies` only
 * exposes a company's own record to authenticated users.
 *
 * `?scope=share` is used by the "Share CV with companies" checkbox modal: that
 * list must work even when the admin has hidden the "Listed Companies" box
 * (`show_listed_companies = false`), because sharing a CV is a privacy action,
 * not a dashboard widget. Only approved companies are ever returned.
 */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const forSharing = (new URL(req.url).searchParams.get('scope') || '').toLowerCase() === 'share';
  if (isCompanyUser(user) && !forSharing) return NextResponse.json({ companies: [], enabled: false });

  try {
    const admin = createAdminClient();

    const [{ data: settings }, { data: companies, error }] = await Promise.all([
      admin.from('app_settings').select('show_listed_companies').eq('id', 1).maybeSingle(),
      admin
        .from('companies')
        .select('id, company_name, chat_id, industry, country, is_approved')
        .order('company_name', { ascending: true })
        .limit(200),
    ]);

    if (error) throw error;
    if (!forSharing && settings && settings.show_listed_companies === false) {
      return NextResponse.json({ companies: [], enabled: false });
    }

    const list = (companies || [])
      .filter((company: any) => company.is_approved !== false)
      .map((company: any) => ({
        id: company.id,
        companyName: company.company_name || 'Company',
        chatId: company.chat_id || '',
        industry: company.industry || '',
        country: company.country || '',
      }));

    return NextResponse.json({ companies: list, enabled: true });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'companies_load_failed' }, { status: 500 });
  }
}
