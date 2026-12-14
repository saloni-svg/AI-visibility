-- What every DataForSEO call cost (DataForSEO sends the price back with each reply), so the
-- monthly spend can be split by feature.
create table if not exists dataforseo_costs (
  id bigserial primary key,
  path text not null,
  feature text not null,
  cost numeric not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists dataforseo_costs_created_at on dataforseo_costs (created_at desc);
alter table dataforseo_costs enable row level security;
