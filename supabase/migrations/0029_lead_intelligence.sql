-- Agency › Lead intelligence: the clients whose leads are tracked live, and every lead they get.
-- Run this once in the Supabase SQL editor.

create table if not exists li_clients (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique references agency_clients(id) on delete cascade,
  services text[] not null default '{}',
  key text not null unique,            -- the client's lead address: /api/leads/in/<key>
  secret text not null,                -- the "key" Google Ads lead forms send with each lead
  crm_account text,                    -- GoHighLevel / monday.com to sync: same format as report_settings.leads_account
  synced_at timestamptz,
  sync_error text,
  snippet_seen_at timestamptz,         -- the website snippet last reported in
  snippet_host text,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists li_leads (
  id uuid primary key default gen_random_uuid(),
  li_client uuid not null references li_clients(id) on delete cascade,
  channel text not null default 'other',   -- google_ads, meta, website, seo, social, gbp, phone, referral, manual, other
  via text not null default 'webhook',     -- snippet, ghl, monday, google_ads_form, webhook, manual
  external_id text,                        -- the lead's id in the tool it came from (stops duplicates)
  name text, email text, phone text, message text,
  source_label text,                       -- the source as the tool named it
  campaign text, keyword text, page text,
  status text not null default 'new',      -- new, contacted, qualified, won, lost
  stage text,                              -- the stage name in GoHighLevel / monday.com
  owner uuid references profiles(id) on delete set null,
  value numeric,
  received_at timestamptz not null default now(),
  first_reply_at timestamptz,
  status_at timestamptz not null default now(),
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),   -- the page asks for leads changed since its last look
  unique (li_client, via, external_id)
);

create index if not exists li_leads_client_time on li_leads (li_client, received_at desc);
create index if not exists li_leads_client_updated on li_leads (li_client, updated_at);

alter table li_clients enable row level security;
alter table li_leads enable row level security;
