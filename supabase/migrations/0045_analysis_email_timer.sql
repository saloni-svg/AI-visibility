-- Free website analysis: the report email goes out 10 minutes after the form is sent.
-- RyzeIQ keeps where to send it (callback) and when it was sent; a timer in Supabase asks RyzeIQ
-- every minute to send the reports that are due (GET /api/analysis/due, safe to call any time).
alter table site_analyses add column if not exists callback text;
alter table site_analyses add column if not exists emailed_at timestamptz;
alter table site_analyses add column if not exists email_tries int not null default 0;
create index if not exists site_analyses_due_idx on site_analyses (created_at) where emailed_at is null and callback is not null;

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('ryzeiq-analysis-emails') where exists (select 1 from cron.job where jobname = 'ryzeiq-analysis-emails');
select cron.schedule('ryzeiq-analysis-emails', '* * * * *', $$ select net.http_get('https://portal.digitalryze.com/api/analysis/due') $$);

-- Today's test reports whose email never went out (one per address): send them on the next minute.
update site_analyses set callback = 'https://digitalryze-analysis.vercel.app/free-analysis/api/done'
where id in ('43ae27b9-7ed0-4a68-a3de-19f888627d0a', 'b27a3793-908f-4052-a44c-b7242170399f', '0c2d8a6b-44cd-46bd-ab2a-699436e64a6d') and emailed_at is null;
