-- Lead intelligence: online store orders (Shopify, WooCommerce, or any store through Zapier / Make),
-- sent to each client's order address /api/leads/orders/<key>. Orders from a known lead mark it won.
create table if not exists li_orders (
  id uuid primary key default gen_random_uuid(),
  li_client uuid not null references li_clients(id) on delete cascade,
  platform text not null default 'other',    -- shopify, woocommerce, other
  external_id text not null,                 -- the order's id in the store (stops duplicates)
  order_number text,
  name text, email text, phone text,
  total numeric not null default 0,
  currency text,
  status text not null default 'paid',       -- paid, pending, partly_refunded, refunded, cancelled, failed, test
  items text,                                -- "Ball valve ×2, Actuator"
  channel text not null default 'other',     -- same channels as li_leads
  source_label text, campaign text, keyword text, page text,
  lead_id uuid references li_leads(id) on delete set null,   -- the lead who placed it, matched by email / phone
  ordered_at timestamptz not null default now(),
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (li_client, platform, external_id)
);

create index if not exists li_orders_client_time on li_orders (li_client, ordered_at desc);

alter table li_orders enable row level security;
