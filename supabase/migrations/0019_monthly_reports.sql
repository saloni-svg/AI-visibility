-- Monthly client reports (Agency › Monthly reports).
-- report_settings: per agency client, which sources go in the report (Google Ads, website traffic
-- from GA4, Search Console), the Windsor.ai account for each, and whether reports are made
-- automatically after each month ends.
-- monthly_reports: the data of each generated report (one row per client, month and source);
-- the PDF is drawn from it on download.
create table if not exists report_settings (
  client_id     uuid primary key references agency_clients(id) on delete cascade,
  include_ads   boolean not null default false,
  include_web   boolean not null default false,
  include_gsc   boolean not null default false,
  ads_account   text,
  ga4_account   text,
  gsc_account   text,
  auto          boolean not null default true,
  updated_at    timestamptz not null default now()
);
alter table report_settings enable row level security;

create table if not exists monthly_reports (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references agency_clients(id) on delete cascade,
  month       text not null,                 -- "2026-11"
  kind        text not null check (kind in ('ads', 'web', 'gsc')),
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  unique (client_id, month, kind)
);
create index if not exists monthly_reports_month_idx on monthly_reports (month);
alter table monthly_reports enable row level security;
