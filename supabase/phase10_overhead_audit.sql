-- Phase 10 - overhead adjustments (+ / -) and a delete audit trail
--
-- "Other overheads" on /company/expenses must never lose history:
--   * every +/- correction is stored in public.company_overhead_adjustments
--     with the amount before, the delta and the amount after;
--   * deleting an overhead soft-deletes it (amount -> 0, is_deleted = true) so
--     the report can still print "deleted on <date> - PKR 6,000.00 removed"
--     instead of silently dropping the expense from the month.
--
-- Idempotent: safe to run more than once.

-- ------------------------------------------------ 1. columns on overheads
alter table public.company_overheads
  add column if not exists original_amount numeric(12, 2) not null default 0,
  add column if not exists is_deleted      boolean       not null default false,
  add column if not exists deleted_at      timestamptz,
  add column if not exists deleted_amount  numeric(12, 2),
  add column if not exists deleted_by      uuid references auth.users(id) on delete set null;

comment on column public.company_overheads.original_amount is
  'Amount the overhead was added with - audit baseline for the +/- trail.';
comment on column public.company_overheads.is_deleted is
  'Soft delete: the row stays for the audit trail, amount is set to 0.';
comment on column public.company_overheads.deleted_amount is
  'Amount that was removed when the overhead was deleted.';

-- Rows created before this migration: the current amount IS the original one.
update public.company_overheads
   set original_amount = amount
 where original_amount = 0
   and amount > 0;

-- ------------------------------------------ 2. adjustment / audit ledger
create table if not exists public.company_overhead_adjustments (
  id            uuid primary key default gen_random_uuid(),
  overhead_id   uuid not null references public.company_overheads(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  -- create | adjust | delete | restore
  action        text not null default 'adjust',
  -- +500 = amount increased, -500 = amount reduced, 0 = label/note edit only.
  delta         numeric(12, 2) not null default 0,
  amount_before numeric(12, 2) not null default 0,
  amount_after  numeric(12, 2) not null default 0,
  notes         text not null default '',
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint company_overhead_adjustments_action_check
    check (action in ('create', 'adjust', 'delete', 'restore'))
);

create index if not exists company_overhead_adjustments_overhead_idx
  on public.company_overhead_adjustments (overhead_id, created_at);
create index if not exists company_overhead_adjustments_company_idx
  on public.company_overhead_adjustments (company_id, created_at desc);

-- Every existing overhead gets its "added" event, so the trail starts with the
-- amount it was created with (nothing is invented).
insert into public.company_overhead_adjustments
  (overhead_id, company_id, action, delta, amount_before, amount_after, notes, created_by, created_at)
select o.id,
       o.company_id,
       'create',
       o.original_amount,
       0,
       o.original_amount,
       o.notes,
       o.created_by,
       o.created_at
  from public.company_overheads o
 where not exists (
   select 1 from public.company_overhead_adjustments a where a.overhead_id = o.id
 );

-- --------------------------------------------------------- 3. RLS / grants
alter table public.company_overhead_adjustments enable row level security;

revoke all on public.company_overhead_adjustments from anon, authenticated;
grant all  on public.company_overhead_adjustments to service_role;

-- --------------------------------------------------------- 4. verification
-- select id, label, original_amount, amount, is_deleted, deleted_at, deleted_amount
--   from public.company_overheads order by created_at;
-- select * from public.company_overhead_adjustments order by created_at;
