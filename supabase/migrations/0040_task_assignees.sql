-- Task management: a task can be assigned to several people. "assignees" holds everyone it's
-- assigned to; "assignee" stays as the first of them, so older code and reports keep working.
alter table agency_tasks add column if not exists assignees uuid[] not null default '{}';
update agency_tasks set assignees = array[assignee] where assignee is not null and cardinality(assignees) = 0;
create index if not exists agency_tasks_assignees_idx on agency_tasks using gin (assignees);
