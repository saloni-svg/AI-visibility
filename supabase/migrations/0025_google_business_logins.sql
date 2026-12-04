-- Monthly reports › GMB: several Google accounts can be connected (each owns or manages different
-- clients' Business Profiles). Every location they can see shows in the GMB drop-down.
-- Replaces the single sign-in of migration 0024 (copied over). Tokens are only readable with the
-- service role key (RLS on, no policies).
create table if not exists google_business_logins (
  id            uuid primary key default gen_random_uuid(),
  google_email  text unique,
  refresh_token text not null,
  access_token  text,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
alter table google_business_logins enable row level security;

do $$ begin
  if to_regclass('public.google_business_agency') is not null then
    insert into google_business_logins (google_email, refresh_token, access_token, expires_at, created_at)
      select google_email, refresh_token, access_token, expires_at, created_at from google_business_agency
      on conflict (google_email) do nothing;
  end if;
end $$;
