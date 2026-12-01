-- Agency dashboard: project status options become Healthy / Needs attention / At risk.
-- Existing clients: "Project working well" and "Happy & satisfied" become Healthy.
alter table agency_clients drop constraint if exists agency_clients_health_check;
update agency_clients set health = 'healthy' where health in ('working', 'happy');
alter table agency_clients alter column health set default 'healthy';
alter table agency_clients add constraint agency_clients_health_check check (health in ('healthy', 'attention', 'at_risk'));
