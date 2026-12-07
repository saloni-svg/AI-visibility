-- Monthly reports: changes made to a client's report for one month before sending it: pages or
-- whole sections hidden, notes added to pages, the written text (Observations & Recommendations,
-- AI insights) rewritten, and extra pages added. The generated data itself is never changed, so
-- "Reset to original" just removes the row. Read and written only with the service role key
-- (RLS on, no policies), like every other table.
create table if not exists monthly_report_edits (
  client_id   uuid not null references agency_clients(id) on delete cascade,
  month       text not null,
  edits       jsonb not null default '{}'::jsonb,
  updated_by  uuid references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (client_id, month)
);
alter table monthly_report_edits enable row level security;
