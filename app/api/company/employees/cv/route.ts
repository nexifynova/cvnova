import { NextResponse } from 'next/server';
import { loadCandidateProfile, redactCv, resolveCompany } from '@/lib/company-server';
import { getConsent } from '@/lib/account-status';
import { getTemplate } from '@/lib/templates';

/**
 * Phase 8 - "View CV" on the company roster (/company/employees).
 *
 * GET ?id=<company_employees.id>
 *
 * The candidate's public consent is NOT required here: the CV belongs to an
 * employee the company registered, so the employer may always open it. Contact
 * details still obey the candidate's "let companies contact me" switch, and the
 * account link (employee_user_id) is mandatory - that stops a company from
 * probing arbitrary email addresses through this endpoint.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const id = new URL(req.url).searchParams.get('id') || '';
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'employee_id_required' }, { status: 400 });

    const { data: settings } = await ctx.admin
      .from('app_settings')
      .select('enable_employee_cv_view')
      .eq('id', 1)
      .maybeSingle();
    if ((settings as any)?.enable_employee_cv_view === false) {
      return NextResponse.json({ error: 'employee_cv_view_disabled' }, { status: 403 });
    }

    const { data: employee, error: employeeError } = await ctx.admin
      .from('company_employees')
      .select('*')
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .maybeSingle();
    if (employeeError) throw employeeError;
    if (!employee) return NextResponse.json({ error: 'employee_not_found' }, { status: 404 });
    if (!employee.employee_user_id) {
      return NextResponse.json({ error: 'employee_account_missing' }, { status: 409 });
    }

    // Most recent saved CV of the linked account; older rows fall back to email.
    const { data: docs, error: docError } = await ctx.admin
      .from('generated_documents')
      .select('*')
      .eq('document_type', 'CV')
      .eq('user_id', employee.employee_user_id)
      .order('created_at', { ascending: false })
      .limit(1);
    if (docError) throw docError;

    let doc = (docs || [])[0] || null;
    if (!doc && employee.email) {
      const { data: byEmail } = await ctx.admin
        .from('generated_documents')
        .select('*')
        .eq('document_type', 'CV')
        .ilike('email', String(employee.email))
        .order('created_at', { ascending: false })
        .limit(1);
      doc = (byEmail || [])[0] || null;
    }

    if (!doc) return NextResponse.json({ error: 'employee_cv_missing' }, { status: 404 });

    const profile = await loadCandidateProfile(ctx.admin, doc);
    const consent = getConsent(profile);
    const redacted = redactCv(doc.full_data, profile);
    const meta = getTemplate(doc.template_name);

    return NextResponse.json({
      document: {
        id: doc.id,
        template: meta.id,
        templateName: meta.name,
        ats: meta.ats,
        createdAt: doc.created_at,
        canContact: consent.allowContact,
        contact: redacted.contact,
        fullData: redacted.data,
      },
      employee: {
        id: employee.id,
        empId: String(employee.emp_id || ''),
        fullName: String(employee.full_name || 'Employee'),
        appliedField: String(employee.applied_field || ''),
        joinedOn: String(employee.joined_on || '').slice(0, 10),
      },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'employee_cv_load_failed' }, { status: 500 });
  }
}
