-- Monthly reports: more sections to choose from per client — Google Business Profile (GMB),
-- Meta Ads, Keyword Rank Report, AI Insights (AI search visibility) and Observations &
-- Recommendations (written from the month's data).
alter table report_settings add column if not exists include_gmb boolean not null default false;
alter table report_settings add column if not exists include_meta boolean not null default false;
alter table report_settings add column if not exists include_ranks boolean not null default false;
alter table report_settings add column if not exists include_ai boolean not null default false;
alter table report_settings add column if not exists include_recs boolean not null default false;
alter table report_settings add column if not exists gmb_account text;
alter table report_settings add column if not exists meta_account text;
alter table monthly_reports drop constraint if exists monthly_reports_kind_check;
alter table monthly_reports add constraint monthly_reports_kind_check check (kind in ('ads', 'web', 'gsc', 'gmb', 'meta', 'ranks', 'ai', 'recs'));
