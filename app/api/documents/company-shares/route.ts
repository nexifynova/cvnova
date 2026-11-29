import { NextResponse } from 'next/server';
import { createAdminClient, getUserFromRequest } from '@/lib/supabase-admin';

/**
 * Phase 9 - share one CV with several companies at once (checkbox list).
 *
 * GET   returns every company this user already shared their CVs with, so the
 *       dashboard can pre-tick the boxes.
 * POST  replaces the selection for one document: `{ documentId, companyIds }`.
 *       An empty list un-shares the document from every company.
 *
 * The account-level consent ("Show my CV to companies") is still required,
 * exactly like /api/documents/visibility, and only CV documents can be shared.
 * Service role only: RLS on document_company_shares is closed.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ShareRow = { document_id: string; company_id: string; shared_at: string };

/** Returns the document only when the caller owns it (account id or email). */
async function loadOwnedDocument(
  admin: ReturnType<typeof createAdminClient>,
  documentId: string,
  user: { id: string; email?: string | null },
) {
  const { data: doc } = await admin
    .from('generated_documents')
    .select('id, user_id, email, document_type')
    .eq('id', documentId)
    .maybeSingle();
  if (!doc) return null;

  const ownerEmail = String(doc.email || '').trim().toLowerCase();
  const myEmail = String(user.email || '').trim().toLowerCase();
  const owns = doc.user_id ? doc.user_id === user.id : !!myEmail && ownerEmail === myEmail;
  return owns ? doc : null;
}

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('document_company_shares')
      .select('document_id, company_id, shared_at')
      .eq('owner_user_id', user.id)
      .order('shared_at', { ascending: false })
      .limit(1000);
    if (error) throw error;

    const rows = (data || []) as ShareRow[];
    const companyIds = Array.from(new Set(rows.map((row) => String(row.company_id)).filter(Boolean)));
    let nameById = new Map<string, string>();
    if (companyIds.length > 0) {
      const { data: companies } = await admin.from('companies').select('id, company_name').in('id', companyIds);
      nameById = new Map(
        (companies || []).map((company: any) => [
          String(company.id),
          String(company.company_name || 'Company'),
        ]),
      );
    }

    return NextResponse.json({
      shares: rows.map((row) => ({
        documentId: String(row.document_id),
        companyId: String(row.company_id),
        companyName: nameById.get(String(row.company_id)) || 'Company',
        sharedAt: row.shared_at ? String(row.shared_at) : '',
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'company_shares_load_failed' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  try {
    const body = await req.json().catch(() => ({} as any));
    const documentId = String(body?.documentId || '').trim();
    if (!UUID_RE.test(documentId)) {
      return NextResponse.json({ error: 'documentId_required' }, { status: 400 });
    }

    const rawIds: unknown = body?.companyIds ?? body?.company_ids ?? [];
    if (!Array.isArray(rawIds)) {
      return NextResponse.json({ error: 'companyIds_required' }, { status: 400 });
    }
    const requested = Array.from(
      new Set(rawIds.map((value) => String(value || '').trim()).filter((value) => UUID_RE.test(value))),
    ).slice(0, 200);

    const admin = createAdminClient();
    const doc = await loadOwnedDocument(admin, documentId, user);
    if (!doc) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (doc.document_type && doc.document_type !== 'CV') {
      return NextResponse.json({ error: 'only_cv_documents_can_be_shared' }, { status: 400 });
    }

    // Sharing with at least one company needs the consent flag, so nothing is
    // published without the candidate turning it on first.
    if (requested.length > 0) {
      const { data: profile } = await admin
        .from('user_profiles')
        .select('consent_share_cv, is_deactivated')
        .eq('id', user.id)
        .maybeSingle();
      if (!profile?.consent_share_cv || profile?.is_deactivated) {
        return NextResponse.json({ error: 'consent_required' }, { status: 409 });
      }
    }

    // Only real, approved companies can receive a CV.
    let validIds: string[] = [];
    if (requested.length > 0) {
      const { data: companies, error: companyError } = await admin
        .from('companies')
        .select('id, company_name, is_approved')
        .in('id', requested);
      if (companyError) throw companyError;
      validIds = (companies || [])
        .filter((company: any) => company.is_approved !== false)
        .map((company: any) => String(company.id));
    }

    const { error: deleteError } = await admin
      .from('document_company_shares')
      .delete()
      .eq('document_id', documentId)
      .eq('owner_user_id', user.id);
    if (deleteError) throw deleteError;

    if (validIds.length > 0) {
      const { error: insertError } = await admin.from('document_company_shares').insert(
        validIds.map((companyId) => ({
          document_id: documentId,
          company_id: companyId,
          owner_user_id: user.id,
        })),
      );
      if (insertError) throw insertError;
    }

    let nameById = new Map<string, string>();
    if (validIds.length > 0) {
      const { data: companies } = await admin.from('companies').select('id, company_name').in('id', validIds);
      nameById = new Map(
        (companies || []).map((company: any) => [
          String(company.id),
          String(company.company_name || 'Company'),
        ]),
      );
    }

    return NextResponse.json({
      success: true,
      documentId,
      shares: validIds.map((companyId) => ({
        documentId,
        companyId,
        companyName: nameById.get(companyId) || 'Company',
        sharedAt: new Date().toISOString(),
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'company_shares_save_failed' }, { status: 500 });
  }
}