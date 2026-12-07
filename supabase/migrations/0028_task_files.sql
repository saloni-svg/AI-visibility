-- Task management: files attached to a task (briefs, designs, documents). The files are kept in a
-- private Supabase Storage bucket, "task-files"; each task lists its files in agency_tasks.attachments
-- ([{ path, name, size, type }]). Only people who can see the task can download them, through
-- short-lived links made by the server. A duplicated task shares its files with the original.
alter table agency_tasks add column if not exists attachments jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit)
values ('task-files', 'task-files', false, 26214400)   -- 25 MB a file
on conflict (id) do nothing;
