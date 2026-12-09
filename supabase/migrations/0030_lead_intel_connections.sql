-- Lead intelligence: connect Google Ads, Google Business Profile and CallRail per client.
-- Run this once in the Supabase SQL editor (after 0029).

alter table li_clients add column if not exists ads_account text;        -- "<customer id>@<manager id>" (or just the id)
alter table li_clients add column if not exists ads_name text;
alter table li_clients add column if not exists gbp_location text;       -- "gbp:accounts/…/locations/…"
alter table li_clients add column if not exists gbp_name text;
alter table li_clients add column if not exists callrail jsonb;          -- { key, account, company, company_name, webhook }
alter table li_clients add column if not exists source_sync jsonb not null default '{}'; -- { ads|gbp|callrail: { at, error } }

-- Google Business Profile: Google only gives daily counts, not who called.
create table if not exists li_daily (
  li_client uuid not null references li_clients(id) on delete cascade,
  day date not null,
  calls int not null default 0,
  website_clicks int not null default 0,
  directions int not null default 0,
  primary key (li_client, day)
);
alter table li_daily enable row level security;
