-- Monthly reports: one agency-wide Google Business Profile sign-in (the Google account that owns or
-- manages the clients' Business Profiles). The GMB section then lists every location it can see,
-- and reads views, calls, website clicks, directions and reviews straight from Google.
-- One row (id = 1). Tokens are only readable with the service role key (RLS on, no policies).
create table if not exists google_business_agency (
  id            int primary key default 1 check (id = 1),
  google_email  text,
  refresh_token text not null,
  access_token  text,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
alter table google_business_agency enable row level security;
