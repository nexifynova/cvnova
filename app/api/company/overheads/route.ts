import { NextResponse } from 'next/server';
import { resolveCompany } from '@/lib/company-server';
import { mapCompanyOverhead, money, PAYSLIP_PERIOD_RE } from '@/lib/payroll';

/**
 * Phase 9 / 10 - "Other overheads" used by the
 * "Company Paid Salary Records and Other Overheads" report.
 *
 * GET    lists the company's overheads (newest month first) with their full
 *        audit trail, optionally filtered by `?period=YYYY-MM`. Soft-deleted
 *        rows stay in the list (amount 0 + `isDeleted`) so nothing disappears.
 * POST   adds one overhead for a month (label + amount + note) and writes the
 *        first "create" event of the audit trail.
 * PATCH  `{ id, delta, adjustNote }` raises / lowers the amount by a signed
 *        amount (+500 / -500) and stores the change, who made it and why.
 *        `{ id, amount }` sets an absolute amount (recorded as a +/- event).
 *        `{ id, restore: true }` brings a deleted overhead back.
 * DELETE soft deletes: the row keeps `is_deleted`, `deleted_at` and
 *        `deleted_amount`, the amount becomes 0, so the report prints
 *        "deleted on <date> - PKR 6,000.00 removed".
 *
 * Service role only (RLS on company_overheads is closed).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Reloads one overhead together with its whole audit trail. */
async function loadOverhead(admin: any, id: string, companyId: string) {
  const { data, error } = await admin
    .from('company_overheads')
    .select('*, company_overhead_adjustments(*)')
    .eq('id', id)
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapCompanyOverhead(data) : null;
}

/** Appends one audit event; the amount history is never thrown away. */
async function logEvent(
  admin: any,
  event: {
    overhead_id: string;
    company_id: string;
    action: 'create' | 'adjust' | 'delete' | 'restore';
    delta: number;
    amount_before: number;
    amount_after: number;
    notes?: string;
    created_by?: string | null;
  },
) {
  const { error } = await admin.from('company_overhead_adjustments').insert({
    overhead_id: event.overhead_id,
    company_id: event.company_id,
    action: event.action,
    delta: event.delta,
    amount_before: event.amount_before,
    amount_after: event.amount_after,
    notes: String(event.notes || '').slice(0, 300).trim(),
    created_by: event.created_by || null,
  });
  if (error) throw error;
}

export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const period = (new URL(req.url).searchParams.get('period') || '').trim();

    let query = ctx.admin
      .from('company_overheads')
      .select('*, company_overhead_adjustments(*)')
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

    const notes = String(body?.notes || '').slice(0, 300).trim();

    const { data: saved, error } = await ctx.admin
      .from('company_overheads')
      .insert({
        company_id: ctx.user.id,
        period,
        label,
        amount,
        // Phase 10 - the baseline the +/- trail starts from.
        original_amount: amount,
        notes,
        created_by: ctx.user.id,
      })
      .select('*')
      .single();
    if (error) throw error;

    await logEvent(ctx.admin, {
      overhead_id: String(saved.id),
      company_id: ctx.user.id,
      action: 'create',
      delta: amount,
      amount_before: 0,
      amount_after: amount,
      notes,
      created_by: ctx.user.id,
    });

    const overhead = await loadOverhead(ctx.admin, String(saved.id), ctx.user.id);

    return NextResponse.json({ success: true, overhead }, { status: 201 });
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

    const { data: current, error: loadError } = await ctx.admin
      .from('company_overheads')
      .select('*')
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!current) return NextResponse.json({ error: 'overhead_not_found' }, { status: 404 });

    const isDeleted = current.is_deleted === true;
    const currentAmount = money(current.amount);
    const patch: Record<string, unknown> = {};
    const auditNote = String(body?.adjustNote ?? body?.reason ?? '').slice(0, 300).trim();

    /* ---------------------------------------------- restore a deleted row */
    if (body?.restore === true) {
      if (!isDeleted) return NextResponse.json({ error: 'overhead_not_deleted' }, { status: 400 });
      const restoreAmount = money(current.deleted_amount) || money(current.original_amount);
      if (restoreAmount <= 0) {
        return NextResponse.json({ error: 'overhead_restore_amount_missing' }, { status: 400 });
      }

      const { error: restoreError } = await ctx.admin
        .from('company_overheads')
        .update({
          amount: restoreAmount,
          is_deleted: false,
          deleted_at: null,
          deleted_amount: null,
          deleted_by: null,
        })
        .eq('id', id)
        .eq('company_id', ctx.user.id);
      if (restoreError) throw restoreError;

      await logEvent(ctx.admin, {
        overhead_id: id,
        company_id: ctx.user.id,
        action: 'restore',
        delta: restoreAmount,
        amount_before: 0,
        amount_after: restoreAmount,
        notes: auditNote,
        created_by: ctx.user.id,
      });

      return NextResponse.json({
        success: true,
        overhead: await loadOverhead(ctx.admin, id, ctx.user.id),
      });
    }

    if (isDeleted) {
      return NextResponse.json({ error: 'overhead_deleted' }, { status: 409 });
    }

    /* ------------------------------------ +/- adjustment or absolute edit */
    let nextAmount: number | null = null;
    if (body?.delta !== undefined && body?.delta !== null && body?.delta !== '') {
      const delta = Math.round((Number(body.delta) || 0) * 100) / 100;
      if (!delta) return NextResponse.json({ error: 'no_changes' }, { status: 400 });
      nextAmount = round2(currentAmount + delta);
      if (nextAmount < 0) {
        return NextResponse.json(
          {
            error: 'overhead_adjustment_too_large',
            message: 'You cannot subtract more than the current overhead amount.',
          },
          { status: 400 },
        );
      }
    } else if (body?.amount !== undefined) {
      nextAmount = money(body.amount);
      if (nextAmount <= 0) {
        return NextResponse.json({ error: 'overhead_amount_required' }, { status: 400 });
      }
    }

    if (nextAmount !== null) patch.amount = nextAmount;

    if (body?.label !== undefined) {
      const label = String(body.label || '').trim().slice(0, 120);
      if (label.length < 2) return NextResponse.json({ error: 'overhead_label_required' }, { status: 400 });
      patch.label = label;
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

    // Every amount change is an audited event - +500 or -500, never a silent
    // overwrite, so the report can always show how the figure was reached.
    if (nextAmount !== null && nextAmount !== currentAmount) {
      await logEvent(ctx.admin, {
        overhead_id: id,
        company_id: ctx.user.id,
        action: 'adjust',
        delta: round2(nextAmount - currentAmount),
        amount_before: currentAmount,
        amount_after: nextAmount,
        notes: auditNote,
        created_by: ctx.user.id,
      });
    }

    return NextResponse.json({
      success: true,
      overhead: await loadOverhead(ctx.admin, id, ctx.user.id),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overhead_update_failed' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const url = new URL(req.url);
    const id = (url.searchParams.get('id') || '').trim();
    const reason = (url.searchParams.get('reason') || '').slice(0, 300).trim();
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'overhead_id_required' }, { status: 400 });

    const { data: current, error: loadError } = await ctx.admin
      .from('company_overheads')
      .select('*')
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!current || current.is_deleted === true) {
      return NextResponse.json({ error: 'overhead_not_found' }, { status: 404 });
    }

    const removedAmount = money(current.amount);

    // Soft delete: the row keeps its place in the month, the amount drops to 0
    // and the removed figure is stored so the report can still print it.
    const { error: updateError } = await ctx.admin
      .from('company_overheads')
      .update({
        amount: 0,
        is_deleted: true,
        deleted_at: new Date().toISOString(),
        deleted_amount: removedAmount,
        deleted_by: ctx.user.id,
      })
      .eq('id', id)
      .eq('company_id', ctx.user.id);
    if (updateError) throw updateError;

    await logEvent(ctx.admin, {
      overhead_id: id,
      company_id: ctx.user.id,
      action: 'delete',
      delta: -removedAmount,
      amount_before: removedAmount,
      amount_after: 0,
      notes: reason,
      created_by: ctx.user.id,
    });

    return NextResponse.json({
      success: true,
      id,
      overhead: await loadOverhead(ctx.admin, id, ctx.user.id),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'overhead_delete_failed' }, { status: 500 });
  }
}