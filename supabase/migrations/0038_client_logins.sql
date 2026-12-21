-- Client dashboard (portal.digitalryze.com/client-dashboard): logins for a client's own people.
-- A "client" login sees only its own Lead intelligence client, nothing else in RyzeIQ.
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('owner', 'admin', 'account_manager', 'user', 'client'));
alter table profiles add column if not exists li_client_id uuid references li_clients(id) on delete set null;
create index if not exists profiles_li_client_id on profiles (li_client_id);
