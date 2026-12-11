-- Lead intelligence: removed leads are kept, hidden, so the 3-minute sync from Google Ads, CallRail,
-- GoHighLevel and monday.com doesn't bring them back.
alter table li_leads add column if not exists removed_at timestamptz;
