-- =====================================================================
-- Phase 9 - Advanced payroll
-- ---------------------------------------------------------------------
-- Adds, all additive + idempotent (safe to re-run on production):
--   1. company_employees.basic_salary / salary_currency
--         -> "Appointed at basic salary" shown on the roster, and the base
--            for the automatic per-day salary / absent deduction.
--   2. company_payslips: salary date range, overtime hours/minutes/rate,
--         per-day salary, absent days, advance salary + paid date and the
--         approver name snapshot. Every new column has a default, so the
--         existing Phase 8 slips keep working untouched.
--   3. company_payroll_settings: ONE salary approver per company (the name
--         printed above "Signature and Stamp by Authorized Person/Entity").
--   4. employee_increments: one row per increment (effective date, previous
--         salary, %, amount, new salary) so "Previous + Increment = Current"
--         can always be rebuilt, and the roster basic salary is updated.
--   5. company_overheads: month-wise custom overheads (electricity, rent,
--         internet ...) for the "Company Paid Salary Records & Other
--         Overheads" report.
--   6. document_company_shares: many companies per CV (checkbox sharing).
--
-- Every table is service-role only (RLS on, no anon/authenticated grants),
-- exactly like company_payslips in Phase 8: salary data never reaches a
-- browser session directly.
-- =====================================================================

-- ------------------------------------------------ 1. appointed basic salary
alter table public.company_employees
  add column if not exists basic_salary    numeric(12, 2) not null default 0,
  add column if not exists salary_currency text not null default 'PKR';

alter table public.company_employees
  drop constraint if exists company_employees_basic_salary_check;
alter table public.company_employees
  add constraint company_employees_basic_salary_check check (basic_salary >= 0);

-- ------------------------------------------------------- 2. payslip upgrade
alter table public.company_payslips
  -- Salary date range replaces the "whole calendar month" assumption, so a
  -- half month / 26-day cycle prints exactly as it was paid.
  add column if not exists period_start     date,
  add column if not exists period_end       date,
  -- Overtime: hours + minutes + hourly rate -> amount (overtime column).
  add column if not exists overtime_hours   numeric(6, 2)  not null default 0,
  add column if not exists overtime_minutes integer        not null default 0,
  add column if not exists overtime_rate    numeric(12, 2) not null default 0,
  -- Absent: per-day salary snapshot x absent days -> absent_deduction.
  add column if not exists per_day_salary   numeric(12, 2) not null default 0,
  add column if not exists absent_days      numeric(6, 2)  not null default 0,
  -- Advance salary paid in this month (a deduction) + the date it was paid.
  add column if not exists advance_salary   numeric(12, 2) not null default 0,
  add column if not exists advance_date     date,
  -- Snapshot of the company's salary approver at save time.
  add column if not exists approved_by      text           not null default '';

-- Existing slips: derive the range from pay_period (first .. last day).
update public.company_payslips
   set period_start = (pay_period || '-01')::date
 where period_start is null
   and pay_period ~ '^\d{4}-(0[1-9]|1[0-2])$';

update public.company_payslips
   set period_end = ((period_start + interval '1 month') - interval '1 day')::date
 where period_end is null
   and period_start is not null;


-- --------------------------------------------------- 3. salary approver (1)
create table if not exists public.company_payroll_settings (
  company_id           uuid primary key references public.companies(id) on delete cascade,
  -- "Write the Concern person who will approve salary" - one field.
  approver_name        text not null default '',
  approver_designation text not null default '',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ------------------------------------------------------ 4. salary increments
create table if not exists public.employee_increments (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies(id) on delete cascade,
  employee_id       uuid not null references public.company_employees(id) on delete cascade,
  effective_date    date not null,
  -- Snapshot of the salary BEFORE the increment, so deleting a mistaken
  -- increment can restore the employee to exactly this value.
  previous_salary   numeric(12, 2) not null default 0,
  increment_percent numeric(6, 2)  not null default 0,
  increment_amount  numeric(12, 2) not null default 0,
  new_salary        numeric(12, 2) not null default 0,
  notes             text not null default '',
  created_by        uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint employee_increments_amounts_check check (
    increment_amount >= 0 and increment_percent >= 0 and new_salary >= 0
  )
);

create index if not exists employee_increments_employee_idx
  on public.employee_increments (employee_id, effective_date desc);
create index if not exists employee_increments_company_idx
  on public.employee_increments (company_id, effective_date desc);

-- ---------------------------------------------------------- 5. overheads
create table if not exists public.company_overheads (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  -- Month the overhead belongs to (YYYY-MM), same shape as pay_period.
  period      text not null,
  -- Free text so a company can invent any label (electricity, internet...).
  label       text not null default '',
  amount      numeric(12, 2) not null default 0,
  notes       text not null default '',
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint company_overheads_period_check check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  constraint company_overheads_amount_check check (amount >= 0)
);

create index if not exists company_overheads_company_period_idx
  on public.company_overheads (company_id, period desc);

-- ------------------------------------- 6. CV <-> company shares (checkboxes)
create table if not exists public.document_company_shares (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references public.generated_documents(id) on delete cascade,
  company_id    uuid not null references public.companies(id) on delete cascade,
  -- Owner of the document: lets the dashboard list "my" shares without a join.
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  shared_at     timestamptz not null default now(),
  constraint document_company_shares_unique unique (document_id, company_id)
);

create index if not exists document_company_shares_owner_idx
  on public.document_company_shares (owner_user_id);
create index if not exists document_company_shares_company_idx
  on public.document_company_shares (company_id);


-- ------------------------------------------------------- 7. updated_at touch
drop trigger if exists company_payroll_settings_touch_updated_at on public.company_payroll_settings;
create trigger company_payroll_settings_touch_updated_at
before update on public.company_payroll_settings
for each row execute function public.company_catalogue_touch_updated_at();

drop trigger if exists employee_increments_touch_updated_at on public.employee_increments;
create trigger employee_increments_touch_updated_at
before update on public.employee_increments
for each row execute function public.company_catalogue_touch_updated_at();

drop trigger if exists company_overheads_touch_updated_at on public.company_overheads;
create trigger company_overheads_touch_updated_at
before update on public.company_overheads
for each row execute function public.company_catalogue_touch_updated_at();

-- ------------------------------------------------------------------ 8. RLS
alter table public.company_payroll_settings   enable row level security;
alter table public.employee_increments        enable row level security;
alter table public.company_overheads          enable row level security;
alter table public.document_company_shares    enable row level security;

revoke all on public.company_payroll_settings from anon, authenticated;
revoke all on public.employee_increments      from anon, authenticated;
revoke all on public.company_overheads        from anon, authenticated;
revoke all on public.document_company_shares  from anon, authenticated;

grant all on public.company_payroll_settings  to service_role;
grant all on public.employee_increments       to service_role;
grant all on public.company_overheads         to service_role;
grant all on public.document_company_shares   to service_role;

-- ---------------------------------------------------------- 9. verification
-- select column_name from information_schema.columns
--  where table_name = 'company_payslips' and column_name in
--        ('period_start','period_end','overtime_hours','absent_days','advance_salary','approved_by');
-- select * from public.company_payroll_settings;
-- select count(*) from public.employee_increments;
-- select count(*) from public.company_overheads;
-- select count(*) from public.document_company_shares;
