-- Meetings › Delete: Fathom meetings removed from RyzeIQ (they stay in Fathom itself).
create table if not exists fathom_hidden (
  owner_id uuid not null references profiles(id) on delete cascade, -- whose Fathom account it's from
  recording_id bigint not null,
  hidden_by uuid references profiles(id) on delete set null,
  hidden_at timestamptz not null default now(),
  primary key (owner_id, recording_id)
);
alter table fathom_hidden enable row level security; -- server only (service role)
