-- Monthly reports › Lead analysis: each client's leads from GoHighLevel or monday.com.
-- lead_sources holds the connections: one row per GoHighLevel sub-account (its Private Integration
-- token and location id) and one per monday.com account (an API token; its boards are listed in each
-- client's Lead analysis section). Read and written only with the service role key (RLS on, no
-- policies), like every other table.
create table if not exists lead_sources (
  id          uuid primary key default gen_random_uuid(),
  provider    text not null check (provider in ('ghl', 'monday')),
  name        text not null,
  token       text not null,
  location_id text,                       -- GoHighLevel sub-account (location) id
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table lead_sources enable row level security;

-- The section in each client's report settings, and its saved data.
alter table report_settings add column if not exists include_leads boolean not null default false;
alter table report_settings add column if not exists leads_account text;   -- "ghl:<id>" or "monday:<id>:<board id>"
alter table monthly_reports drop constraint if exists monthly_reports_kind_check;
alter table monthly_reports add constraint monthly_reports_kind_check check (kind in ('ads', 'web', 'gsc', 'gmb', 'meta', 'ranks', 'ai', 'recs', 'leads'));
