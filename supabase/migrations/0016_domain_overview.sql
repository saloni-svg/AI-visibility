-- Domain overview: one saved result per domain and country (reused for 7 days).
create table if not exists domain_overview (
  id          uuid primary key default gen_random_uuid(),
  domain      text not null,
  country     text not null,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  unique (domain, country)
);
alter table domain_overview enable row level security;
