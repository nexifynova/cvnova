import { NextResponse } from 'next/server';
import { resolveCompany } from '@/lib/company-server';
import { mapCompanyOverhead, money, PAYSLIP_PERIOD_RE } from '@/lib/payroll';

/**
 * Phase 9 - "Other overheads" used by the
 * "Company Paid Salary Records and Other Overheads" report.
 *
 * GET    lists the company's overheads (newest month first), optionally
 *        filtered by `?period=YYYY-MM`.
 * POST   adds one overhead for a month (free-text label + amount + note).
 * PATCH  edits a label / amount / note in place.
 * DELETE removes one overhead.
 *
 * Service role only (RLS on company_overheads is closed).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const period = (new URL(req.url).searchParams.get('period') || '').trim();

    let query = ctx.admin
      .from('company_overheads')
      .select('*')
      .eq('company_id', ctx.user.id)
      .order('period', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);

    if (period) {
      if (!PAYSLIP_PERIOD_RE.test(period)) {
        return NextResponse.json({ error: 'invalid_period' }, { status: 400 });
      }
      query = query.eq('period', period);
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ overheads: (data || []).map(mapCompanyOverhead) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overheads_load_failed' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const body = await req.json().catch(() => ({} as any));
    const period = String(body?.period || '').trim();
    if (!PAYSLIP_PERIOD_RE.test(period)) {
      return NextResponse.json({ error: 'invalid_period' }, { status: 400 });
    }

    const label = String(body?.label || '').trim().slice(0, 120);
    if (label.length < 2) {
      return NextResponse.json({ error: 'overhead_label_required' }, { status: 400 });
    }

    const amount = money(body?.amount ?? body?.amountValue);
    if (amount <= 0) {
      return NextResponse.json({ error: 'overhead_amount_required' }, { status: 400 });
    }

    const { data: saved, error } = await ctx.admin
      .from('company_overheads')
      .insert({
        company_id: ctx.user.id,
        period,
        label,
        amount,
        notes: String(body?.notes || '').slice(0, 300).trim(),
        created_by: ctx.user.id,
      })
      .select('*')
      .single();
    if (error) throw error;

    return NextResponse.json({ success: true, overhead: mapCompanyOverhead(saved) }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overhead_save_failed' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const body = await req.json().catch(() => ({} as any));
    const id = String(body?.id || '').trim();
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'overhead_id_required' }, { status: 400 });

    const patch: Record<string, unknown> = {};

    if (body?.label !== undefined) {
      const label = String(body.label || '').trim().slice(0, 120);
      if (label.length < 2) return NextResponse.json({ error: 'overhead_label_required' }, { status: 400 });
      patch.label = label;
    }
    if (body?.amount !== undefined) {
      const amount = money(body.amount);
      if (amount <= 0) return NextResponse.json({ error: 'overhead_amount_required' }, { status: 400 });
      patch.amount = amount;
    }
    if (body?.notes !== undefined) patch.notes = String(body.notes || '').slice(0, 300).trim();

    if (!Object.keys(patch).length) {
      return NextResponse.json({ error: 'no_changes' }, { status: 400 });
    }

    const { data: updated, error } = await ctx.admin
      .from('company_overheads')
      .update(patch)
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!updated) return NextResponse.json({ error: 'overhead_not_found' }, { status: 404 });

    return NextResponse.json({ success: true, overhead: mapCompanyOverhead(updated) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overhead_update_failed' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const id = (new URL(req.url).searchParams.get('id') || '').trim();
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'overhead_id_required' }, { status: 400 });

    const { data: deleted, error } = await ctx.admin
      .from('company_overheads')
      .delete()
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!deleted) return NextResponse.json({ error: 'overhead_not_found' }, { status: 404 });

    return NextResponse.json({ success: true, id });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overhead_delete_failed' }, { status: 500 });
  }
}