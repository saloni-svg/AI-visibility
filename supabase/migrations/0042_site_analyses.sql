-- Free website analysis: digitalryze.com's form sends a website to RyzeIQ (/api/analysis), which
-- builds the report here; the website shows it and emails it. Read and written only by the server.
create table if not exists site_analyses (
  id uuid primary key default gen_random_uuid(),
  domain text not null,
  country text,
  name text,
  email text,
  status text not null default 'running',   -- running | ready | failed
  step text,                                  -- what it's doing now, while running
  data jsonb,
  error text,
  source text not null default 'website',
  copied_from uuid,                           -- same website analysed in the last 24 hours: its report is reused
  created_at timestamptz not null default now()
);
create index if not exists site_analyses_created_idx on site_analyses (created_at desc);
create index if not exists site_analyses_domain_idx on site_analyses (domain, created_at desc);
alter table site_analyses enable row level security;
