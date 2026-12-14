-- Account managers: a role that sees only the clients chosen for them (Agency › Client overview).
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('owner', 'admin', 'account_manager', 'user'));
alter table profiles add column if not exists client_ids uuid[] not null default '{}';
