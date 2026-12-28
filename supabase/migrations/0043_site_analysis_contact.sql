-- Free website analysis: the visitor's phone number and monthly marketing budget (form step 2).
alter table site_analyses add column if not exists phone text;
alter table site_analyses add column if not exists budget text;
