-- Task management: a task can be for several clients. "client_ids" holds every client it's for;
-- "client_id" stays as the first of them, so older code and reports keep working.
alter table agency_tasks add column if not exists client_ids uuid[] not null default '{}';
update agency_tasks set client_ids = array[client_id] where client_id is not null and cardinality(client_ids) = 0;
create index if not exists agency_tasks_client_ids_idx on agency_tasks using gin (client_ids);
