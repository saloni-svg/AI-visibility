-- Lead intelligence: Google accounts connected only for Lead intelligence's Business Profile
-- listings (they don't show in Monthly reports). Run this once in the Supabase SQL editor.
alter table google_business_logins add column if not exists for_leads boolean not null default false;
