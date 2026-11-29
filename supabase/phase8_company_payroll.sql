-- =====================================================================
-- Phase 8 - Company payroll / compliance + employee payslip sharing
-- ---------------------------------------------------------------------
-- Adds:
--   1. app_settings flags used by the admin "Feature Management" switches:
--        show_company_payroll      -> show /company/payroll in the portal
--        enable_payslip_sharing   -> let a company publish a slip to the
--                                    employee's own CVNova dashboard
--        enable_employee_cv_view  -> show the "View CV" button on the
--                                    company roster (employees page)
--   2. company_payslips: one salary slip per employee per month.
--
-- Everything is additive and idempotent - safe to run on production. The
-- employee name / Emp ID / account id are snapshotted on the slip so payroll
-- history survives a roster removal.
-- =====================================================================

-- ------------------------------------------------------------------ 1. flags
alter table public.app_settings
  add column if not exists show_company_payroll     boolean not null default true,
  add column if not exists enable_payslip_sharing   boolean not null default true,
  add column if not exists enable_employee_cv_view  boolean not null default true;

-- -------------------------------------------------------------- 2. payslips
create table if not exists public.company_payslips (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id) on delete cascade,
  -- Nullable so a deleted roster row keeps the salary history (the Emp ID,
  -- name and account id below are snapshotted at save time).
  employee_id         uuid references public.company_employees(id) on delete set null,
  employee_user_id    uuid references auth.users(id) on delete set null,
  emp_id              text not null default '',
  employee_name       text not null default '',
  employee_email      text not null default '',
  applied_field       text not null default '',
  joined_on           date,
  pay_period          text not null,                       -- YYYY-MM
  currency            text not null default 'PKR',
  basic_salary        numeric(12, 2) not null default 0,
  house_rent_allowance numeric(12, 2) not null default 0,
  medical_allowance   numeric(12, 2) not null default 0,
  transport_allowance numeric(12, 2) not null default 0,
  other_allowance     numeric(12, 2) not null default 0,
  bonus               numeric(12, 2) not null default 0,
  overtime            numeric(12, 2) not null default 0,
  eobi                numeric(12, 2) not null default 0,
  absent_deduction    numeric(12, 2) not null default 0,
  other_deduction     numeric(12, 2) not null default 0,
  gross_salary        numeric(12, 2) not null default 0,
  total_deductions    numeric(12, 2) not null default 0,
  net_salary          numeric(12, 2) not null default 0,
  notes               text not null default '',
  is_shared           boolean not null default false,
  shared_at           timestamptz,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  -- One slip per employee per month; saving again updates that month.
  constraint company_payslips_period_unique unique (company_id, employee_id, pay_period)
);

create index if not exists company_payslips_company_period_idx
  on public.company_payslips (company_id, pay_period desc);

create index if not exists company_payslips_employee_user_idx
  on public.company_payslips (employee_user_id)
  where employee_user_id is not null;

-- ------------------------------------------------------------- 3. timestamp
drop trigger if exists company_payslips_touch_updated_at on public.company_payslips;
create trigger company_payslips_touch_updated_at
before update on public.company_payslips
for each row execute function public.company_catalogue_touch_updated_at();

-- ------------------------------------------------------------------ 4. RLS
-- Slips hold salary data, so every read/write goes through the service role:
-- the company route filters by company_id and the employee route filters by
-- employee_user_id + is_shared = true.
alter table public.company_payslips enable row level security;
revoke all on public.company_payslips from anon, authenticated;
grant all on public.company_payslips to service_role;

-- ----------------------------------------------------------- 5. verification
-- select show_company_payroll, enable_payslip_sharing, enable_employee_cv_view
--   from public.app_settings where id = 1;
-- select count(*) from public.company_payslips;
