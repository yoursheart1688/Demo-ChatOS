-- ChatOS SaaS foundation: organizations, branch access, invitations, platform admins,
-- plans/subscriptions, usage ledger, audit log, transactional outbox and durable jobs.
begin;

create schema if not exists svc_tenant;
create schema if not exists svc_platform;

create table if not exists svc_tenant.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  status text not null default 'active' check (status in ('active','suspended','deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists svc_tenant.organization_properties (
  organization_id uuid not null references svc_tenant.organizations(id) on delete cascade,
  property_id uuid not null unique references svc_shop.properties(id) on delete restrict,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (organization_id, property_id)
);
create index if not exists organization_properties_org_idx
  on svc_tenant.organization_properties(organization_id, is_primary desc, created_at);

create table if not exists svc_tenant.memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references svc_tenant.organizations(id) on delete cascade,
  user_id uuid not null references svc_auth.staff_users(id) on delete cascade,
  role text not null check (role in ('owner','admin','manager','agent','viewer')),
  status text not null default 'active' check (status in ('active','suspended','removed')),
  invited_by uuid references svc_auth.staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index if not exists memberships_user_idx on svc_tenant.memberships(user_id, status);
create index if not exists memberships_org_idx on svc_tenant.memberships(organization_id, status, role);

create table if not exists svc_tenant.membership_properties (
  membership_id uuid not null references svc_tenant.memberships(id) on delete cascade,
  property_id uuid not null references svc_shop.properties(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (membership_id, property_id)
);
create index if not exists membership_properties_property_idx on svc_tenant.membership_properties(property_id);

alter table svc_auth.staff_sessions
  add column if not exists active_property_id uuid references svc_shop.properties(id) on delete set null,
  add column if not exists active_organization_id uuid references svc_tenant.organizations(id) on delete set null;

create table if not exists svc_tenant.invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references svc_tenant.organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner','admin','manager','agent','viewer')),
  property_ids uuid[] not null default '{}'::uuid[],
  token_hash text not null unique,
  invited_by uuid not null references svc_auth.staff_users(id) on delete restrict,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists invitations_org_idx on svc_tenant.invitations(organization_id, created_at desc);
create index if not exists invitations_expiry_idx on svc_tenant.invitations(expires_at) where accepted_at is null and revoked_at is null;

create table if not exists svc_platform.platform_admins (
  user_id uuid primary key references svc_auth.staff_users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists svc_platform.plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  price_monthly_vnd bigint not null default 0 check (price_monthly_vnd >= 0),
  limits jsonb not null default '{}'::jsonb,
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists svc_platform.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references svc_tenant.organizations(id) on delete cascade,
  plan_id uuid not null references svc_platform.plans(id),
  status text not null default 'trialing' check (status in ('trialing','active','past_due','canceled','expired')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','yearly')),
  started_at timestamptz not null default now(),
  trial_ends_at timestamptz,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz not null default (now() + interval '1 month'),
  cancel_at_period_end boolean not null default false,
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_status_idx on svc_platform.subscriptions(status, current_period_end);

create table if not exists svc_platform.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references svc_tenant.organizations(id) on delete cascade,
  subscription_id uuid references svc_platform.subscriptions(id) on delete set null,
  invoice_number text not null unique,
  amount_vnd bigint not null check (amount_vnd >= 0),
  currency text not null default 'VND',
  status text not null default 'draft' check (status in ('draft','open','paid','void','uncollectible')),
  due_at timestamptz,
  paid_at timestamptz,
  provider text,
  provider_reference text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists invoices_org_idx on svc_platform.invoices(organization_id, created_at desc);

create table if not exists svc_platform.usage_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references svc_tenant.organizations(id) on delete cascade,
  property_id uuid references svc_shop.properties(id) on delete set null,
  metric text not null,
  quantity numeric(18,4) not null default 1 check (quantity > 0),
  idempotency_key text,
  dimensions jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);
create index if not exists usage_events_org_time_idx on svc_platform.usage_events(organization_id, occurred_at desc);
create index if not exists usage_events_metric_time_idx on svc_platform.usage_events(organization_id, metric, occurred_at desc);

create table if not exists svc_platform.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references svc_tenant.organizations(id) on delete set null,
  property_id uuid references svc_shop.properties(id) on delete set null,
  actor_user_id uuid references svc_auth.staff_users(id) on delete set null,
  action text not null,
  resource_type text,
  resource_id text,
  ip_address inet,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_org_time_idx on svc_platform.audit_logs(organization_id, created_at desc);

create table if not exists svc_platform.outbox_events (
  id bigint generated always as identity primary key,
  organization_id uuid references svc_tenant.organizations(id) on delete set null,
  property_id uuid references svc_shop.properties(id) on delete set null,
  aggregate_type text not null,
  aggregate_id text not null,
  event_type text not null,
  payload jsonb not null,
  idempotency_key text unique,
  occurred_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  attempts integer not null default 0,
  published_at timestamptz,
  last_error text
);
create index if not exists outbox_pending_idx on svc_platform.outbox_events(available_at, id)
  where published_at is null;

create table if not exists svc_platform.jobs (
  id bigint generated always as identity primary key,
  organization_id uuid references svc_tenant.organizations(id) on delete set null,
  queue text not null default 'default',
  job_type text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  status text not null default 'queued' check (status in ('queued','processing','succeeded','failed','dead')),
  attempts integer not null default 0,
  max_attempts integer not null default 8 check (max_attempts between 1 and 50),
  run_at timestamptz not null default now(),
  locked_until timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists jobs_ready_idx on svc_platform.jobs(queue, run_at, id)
  where status = 'queued';
create index if not exists jobs_reclaim_idx on svc_platform.jobs(locked_until)
  where status = 'processing';

-- Product plans are editable from the platform admin; these values are initial commercial defaults.
insert into svc_platform.plans(code,name,price_monthly_vnd,limits,features) values
 ('trial','Dùng thử',0,'{"branches":1,"seats":3,"monthly_inbound_messages":1000,"monthly_ai_replies":500,"channels":2}'::jsonb,'{"inbox":true,"ai":true,"analytics":false,"api":false}'::jsonb),
 ('starter','Khởi đầu',199000,'{"branches":1,"seats":5,"monthly_inbound_messages":5000,"monthly_ai_replies":2500,"channels":3}'::jsonb,'{"inbox":true,"ai":true,"analytics":true,"api":false}'::jsonb),
 ('growth','Tăng trưởng',499000,'{"branches":3,"seats":15,"monthly_inbound_messages":25000,"monthly_ai_replies":12000,"channels":5}'::jsonb,'{"inbox":true,"ai":true,"analytics":true,"api":true}'::jsonb),
 ('scale','Mở rộng',1499000,'{"branches":10,"seats":50,"monthly_inbound_messages":100000,"monthly_ai_replies":50000,"channels":10}'::jsonb,'{"inbox":true,"ai":true,"analytics":true,"api":true,"priority_support":true}'::jsonb)
on conflict (code) do update set name=excluded.name,price_monthly_vnd=excluded.price_monthly_vnd,limits=excluded.limits,features=excluded.features;

-- Backfill: each existing property becomes a tenant workspace; existing staff keep access.
insert into svc_tenant.organizations(name,slug)
select p.name, left(regexp_replace(lower(p.slug), '[^a-z0-9-]+', '-', 'g'), 63)
from svc_shop.properties p
where not exists (
  select 1 from svc_tenant.organization_properties op where op.property_id=p.id
)
on conflict (slug) do nothing;

insert into svc_tenant.organization_properties(organization_id,property_id,is_primary)
select o.id,p.id,true
from svc_shop.properties p
join svc_tenant.organizations o on o.slug=left(regexp_replace(lower(p.slug), '[^a-z0-9-]+', '-', 'g'), 63)
on conflict (organization_id,property_id) do nothing;

-- The legacy application had one configured workspace/property. Never grant legacy users
-- owner access to every historical property: only map them to the original default workspace.
with legacy_default as (
  select op.organization_id
    from svc_tenant.organization_properties op
    join svc_shop.properties p on p.id=op.property_id
   order by (p.slug='hostia-demo-homestay') desc, p.created_at asc
   limit 1
)
insert into svc_tenant.memberships(organization_id,user_id,role,status)
select d.organization_id,u.id,'owner','active'
from svc_auth.staff_users u
cross join legacy_default d
where not exists (
  select 1 from svc_tenant.memberships m where m.organization_id=d.organization_id and m.user_id=u.id
)
on conflict (organization_id,user_id) do nothing;

insert into svc_tenant.membership_properties(membership_id,property_id)
select m.id,op.property_id
from svc_tenant.memberships m
join svc_tenant.organization_properties op on op.organization_id=m.organization_id
where m.role in ('owner','admin')
on conflict do nothing;

insert into svc_platform.subscriptions(organization_id,plan_id,status,trial_ends_at)
select o.id,p.id,'trialing',now()+interval '14 days'
from svc_tenant.organizations o
cross join svc_platform.plans p
where p.code='trial'
on conflict (organization_id) do nothing;

commit;
