-- AI voice agent (Agents › AI voice agent): DigitalRYZE's Vapi account, connected once with its
-- private API key. Calls are read live from Vapi; nothing else is stored.
create table if not exists vapi_connection (
  id int primary key default 1 check (id = 1),
  api_key text not null,
  connected_by uuid references profiles(id) on delete set null,
  connected_at timestamptz not null default now()
);
alter table vapi_connection enable row level security; -- server only (service role)
