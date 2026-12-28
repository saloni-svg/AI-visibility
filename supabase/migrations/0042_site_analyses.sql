-- Free website analysis: anyone enters a website and email and gets a report by email, with a
-- link to /analysis/<id>. Read and written only by the server (service role).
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
  source text not null default 'test',        -- test (team page) | website (digitalryze.com form)
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  emailed_at timestamptz,
  email_error text
);
create index if not exists site_analyses_created_idx on site_analyses (created_at desc);
create index if not exists site_analyses_domain_idx on site_analyses (domain, created_at desc);
alter table site_analyses enable row level security;
