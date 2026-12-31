-- Lead intelligence: Trash. A removed client or order is kept (removed_at set) and shown in Trash,
-- where it can be put back; only owners and admins delete it for good.
alter table li_clients add column if not exists removed_at timestamptz;
alter table li_clients add column if not exists removed_by uuid;
alter table li_orders add column if not exists removed_at timestamptz;
alter table li_orders add column if not exists removed_by uuid;
create index if not exists li_orders_removed_idx on li_orders (removed_at) where removed_at is not null;
