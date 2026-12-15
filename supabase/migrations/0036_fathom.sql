-- Fathom meetings: each person connects their own Fathom account (Agency › Meetings) and can share
-- a meeting with account managers. A shared meeting keeps a copy of its summary and transcript.

create table if not exists fathom_connections (
  user_id uuid primary key references profiles(id) on delete cascade,
  access_token text,
  refresh_token text not null,
  expires_at timestamptz,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table fathom_connections enable row level security; -- server only (service role)

create table if not exists fathom_meetings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  recording_id bigint not null,
  title text not null,
  started_at timestamptz,
  ended_at timestamptz,
  invitees jsonb not null default '[]',
  fathom_url text,
  summary text,
  transcript jsonb not null default '[]',
  shared_with uuid[] not null default '{}',
  shared_at timestamptz not null default now(),
  unique (owner_id, recording_id)
);
create index if not exists fathom_meetings_shared_with on fathom_meetings using gin (shared_with);
alter table fathom_meetings enable row level security; -- server only (service role)
