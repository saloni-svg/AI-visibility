-- Agency › Sales overview: every lead the agency receives and how far it got (call, proposal, won or
-- lost), its value and who handles it. The sales numbers (new leads, calls, proposals, accepted,
-- conversion rate, pipeline value, expected revenue, team performance) are worked out from these
-- rows. Each stage keeps the date it was reached. Read and written only with the service role key
-- (RLS on, no policies), like every other table.
create table if not exists agency_leads (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,                     -- company or person
  contact_name   text,
  contact_email  text,
  contact_phone  text,
  source         text,                              -- website, referral, LinkedIn …
  services       text[] not null default '{}',
  owner          uuid references auth.users(id) on delete set null,   -- salesperson
  stage          text not null default 'new' check (stage in ('new', 'call_done', 'proposal_sent', 'won', 'lost')),
  value          numeric(14, 2),                    -- expected deal value
  received_on    date not null default current_date,
  call_at        timestamptz,
  proposal_at    timestamptz,
  won_at         timestamptz,
  lost_at        timestamptz,
  stage_at       timestamptz not null default now(),
  expected_close date,
  lost_reason    text,
  notes          text,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists agency_leads_owner_idx on agency_leads (owner);
create index if not exists agency_leads_stage_idx on agency_leads (stage);
alter table agency_leads enable row level security;
