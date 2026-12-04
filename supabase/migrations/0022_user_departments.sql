-- Task management: each user belongs to a department (Designing, Development or Marketing). Users
-- see their department's tasks and their own; owners and admins see everything.
alter table profiles add column if not exists department text check (department in ('designing', 'development', 'marketing'));
