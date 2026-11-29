import { NextResponse } from 'next/server';
import { resolveCompany } from '@/lib/company-server';
import { mapCompanyEmployee } from '@/lib/company-employees';
import {
  incrementAmountFromPercent,
  incrementPercentFromAmount,
  mapEmployeeIncrement,
  money,
  PAYSLIP_DATE_RE,
} from '@/lib/payroll';

/**
 * Phase 9 - employee salary increments.
 *
 * GET    lists the increments of the signed-in company (newest first), with an
 *        optional `?employeeId=` filter for the increment modal.
 * POST   records one increment: the previous salary is the roster's current
 *        basic salary, the % and the amount are synced two ways, and the new
 *        salary is written back to company_employees.basic_salary.
 * DELETE removes a mistaken increment and restores the previous basic salary.
 *
 * Service role only (RLS on employee_increments is closed).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const employeeId = (new URL(req.url).searchParams.get('employeeId') || '').trim();

    let query = ctx.admin
      .from('employee_increments')
      .select('*')
      .eq('company_id', ctx.user.id)
      .order('effective_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);

    if (employeeId) {
      if (!UUID_RE.test(employeeId)) {
        return NextResponse.json({ error: 'employee_id_invalid' }, { status: 400 });
      }
      query = query.eq('employee_id', employeeId);
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ increments: (data || []).map(mapEmployeeIncrement) });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'increments_load_failed' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const body = await req.json().catch(() => ({} as any));
    const employeeId = String(body?.employeeId || '').trim();
    if (!UUID_RE.test(employeeId)) {
      return NextResponse.json({ error: 'employee_required' }, { status: 400 });
    }

    const effectiveDate = String(body?.effectiveDate || '').trim();
    if (!PAYSLIP_DATE_RE.test(effectiveDate) || Number.isNaN(Date.parse(effectiveDate))) {
      return NextResponse.json({ error: 'invalid_effective_date' }, { status: 400 });
    }

    const { data: employee, error: employeeError } = await ctx.admin
      .from('company_employees')
      .select('*')
      .eq('id', employeeId)
      .eq('company_id', ctx.user.id)
      .maybeSingle();
    if (employeeError) throw employeeError;
    if (!employee) return NextResponse.json({ error: 'employee_not_found' }, { status: 404 });

    const previousSalary = money((employee as any).basic_salary);
    if (previousSalary <= 0) {
      return NextResponse.json(
        {
          error: 'basic_salary_required',
          message: 'Set the appointed basic salary first, then add the increment.',
        },
        { status: 422 },
      );
    }

    // Two-way sync: a percentage wins when it is typed, otherwise the amount
    // is the source of truth and the percentage is derived from it.
    const percentInput = money(body?.incrementPercent ?? body?.increment_percent);
    const amountInput = money(body?.incrementAmount ?? body?.increment_amount);
    const incrementAmount =
      percentInput > 0 ? incrementAmountFromPercent(previousSalary, percentInput) : amountInput;
    if (incrementAmount <= 0) {
      return NextResponse.json({ error: 'increment_required' }, { status: 400 });
    }
    const incrementPercent =
      percentInput > 0 ? percentInput : incrementPercentFromAmount(previousSalary, incrementAmount);
    const newSalary = Math.round((previousSalary + incrementAmount) * 100) / 100;

    const { data: saved, error: saveError } = await ctx.admin
      .from('employee_increments')
      .insert({
        company_id: ctx.user.id,
        employee_id: employeeId,
        effective_date: effectiveDate,
        previous_salary: previousSalary,
        increment_percent: incrementPercent,
        increment_amount: incrementAmount,
        new_salary: newSalary,
        notes: String(body?.notes || '').slice(0, 300).trim(),
        created_by: ctx.user.id,
      })
      .select('*')
      .single();
    if (saveError) throw saveError;

    const { data: updated, error: updateError } = await ctx.admin
      .from('company_employees')
      .update({ basic_salary: newSalary })
      .eq('id', employeeId)
      .eq('company_id', ctx.user.id)
      .select('*')
      .maybeSingle();
    if (updateError) throw updateError;

    return NextResponse.json(
      {
        success: true,
        increment: mapEmployeeIncrement(saved),
        employee: updated ? mapCompanyEmployee(updated) : null,
      },
      { status: 201 },
    );
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'increment_save_failed' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const ctx = await resolveCompany(req);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

  try {
    const id = (new URL(req.url).searchParams.get('id') || '').trim();
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'increment_id_required' }, { status: 400 });

    const { data: deleted, error } = await ctx.admin
      .from('employee_increments')
      .delete()
      .eq('id', id)
      .eq('company_id', ctx.user.id)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!deleted) return NextResponse.json({ error: 'increment_not_found' }, { status: 404 });

    // Undo the salary change that the increment wrote to the roster.
    const { data: restored, error: restoreError } = await ctx.admin
      .from('company_employees')
      .update({ basic_salary: money((deleted as any).previous_salary) })
      .eq('id', (deleted as any).employee_id)
      .eq('company_id', ctx.user.id)
      .select('*')
      .maybeSingle();
    if (restoreError) throw restoreError;

    return NextResponse.json({
      success: true,
      id,
      employee: restored ? mapCompanyEmployee(restored) : null,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'increment_delete_failed' }, { status: 500 });
  }
}