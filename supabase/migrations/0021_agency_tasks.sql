-- Agency dashboard › Team tasks: what each team member is working on, for which client, in
-- which department, when it's due and where it stands. Every status change is kept with its date
-- and time (and, for "Need changes", what has to change). Read and written only with the service
-- role key (RLS on, no policies), like every other table.
create table if not exists agency_tasks (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  client_id     uuid references agency_clients(id) on delete set null,
  assignee      uuid references auth.users(id) on delete set null,
  department    text check (department in ('designing', 'development', 'marketing')),
  due_date      date,
  notes         text,
  status        text not null default 'todo' check (status in ('todo', 'in_progress', 'internal_approval', 'client_approval', 'client_approved', 'need_changes', 'done')),
  status_at     timestamptz not null default now(),   -- when the current status was set
  status_by     uuid references auth.users(id) on delete set null,
  change_note   text,                                 -- what has to change (status "Need changes")
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists agency_tasks_assignee_idx on agency_tasks (assignee);
create index if not exists agency_tasks_status_idx on agency_tasks (status);
alter table agency_tasks enable row level security;

create table if not exists agency_task_history (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references agency_tasks(id) on delete cascade,
  status      text not null,
  note        text,
  changed_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists agency_task_history_task_idx on agency_task_history (task_id, created_at desc);
alter table agency_task_history enable row level security;
