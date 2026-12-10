-- 1) Lead intelligence: each lead can be marked Qualified or Unqualified by hand.
alter table li_leads add column if not exists quality text check (quality in ('qualified', 'unqualified'));

-- 2) Task management: departments the owner can add to (Designing, Development and Marketing to start).
create table if not exists departments (
  key        text primary key,
  label      text not null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table departments enable row level security;
insert into departments (key, label) values
  ('designing', 'Designing'), ('development', 'Development'), ('marketing', 'Marketing')
on conflict (key) do nothing;

-- Users and tasks can now be in any of these departments, not only the first three.
alter table profiles drop constraint if exists profiles_department_check;
alter table agency_tasks drop constraint if exists agency_tasks_department_check;
