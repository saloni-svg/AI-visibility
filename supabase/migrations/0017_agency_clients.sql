-- Agency dashboard: the agency's clients, what we do for them, who works on them, how the
-- project is going and the contract dates. Read and written only with the service role key
-- (RLS on, no policies), like every other table.
create table if not exists agency_clients (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  website        text,
  contact_name   text,
  contact_email  text,
  contact_phone  text,
  location       text,
  status         text not null default 'active' check (status in ('active', 'on_hold', 'ended')),
  health         text not null default 'working' check (health in ('working', 'attention', 'happy')),
  services       text[] not null default '{}',
  team           uuid[] not null default '{}',   -- profiles.id of the people assigned
  start_date     date,
  end_date       date,
  notes          text,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists agency_clients_status_idx on agency_clients (status);
alter table agency_clients enable row level security;
