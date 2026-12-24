-- HostIA MVP schema. Run in Supabase (auth.users/auth.uid() are Supabase APIs).
-- Local vanilla PostgreSQL needs pgvector, btree_gist, and an auth schema with
-- auth.users plus auth.uid(); see docs/database.md.
begin;

create extension if not exists pgcrypto;
create extension if not exists btree_gist;
create extension if not exists vector;

create table public.properties (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  address text not null,
  timezone text not null default 'Asia/Ho_Chi_Minh',
  currency text not null default 'VND',
  check_in_time time not null default '14:00',
  check_out_time time not null default '12:00',
  hold_minutes integer not null default 15 check (hold_minutes > 0),
  max_discount_pct numeric(4,2) not null default 0 check (max_discount_pct between 0 and 30),
  created_at timestamptz not null default now()
);

-- Supabase-specific: user_id references the authenticated account table.
create table public.property_members (
  property_id uuid not null references public.properties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','manager','receptionist')),
  primary key (property_id, user_id)
);

create table public.room_types (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  description text not null default '',
  max_adults integer not null check (max_adults > 0),
  max_children integer not null default 0 check (max_children >= 0),
  pets_allowed boolean not null default false,
  base_price bigint not null check (base_price >= 0),
  tags text[] not null default '{}',
  is_active boolean not null default true
);
create index room_types_tags_gin on public.room_types using gin(tags);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  room_type_id uuid not null references public.room_types(id) on delete cascade,
  code text not null,
  is_active boolean not null default true,
  unique (room_type_id, code)
);

create table public.room_type_media (
  id bigint generated always as identity primary key,
  room_type_id uuid not null references public.room_types(id) on delete cascade,
  url text not null,
  kind text not null check (kind in ('image','video')),
  sort_order integer not null default 0
);

create table public.rate_calendar (
  room_type_id uuid not null references public.room_types(id) on delete cascade,
  date date not null,
  price bigint not null check (price >= 0),
  min_stay integer not null default 1 check (min_stay > 0),
  closed boolean not null default false,
  primary key (room_type_id, date)
);

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  full_name text not null,
  phone text,
  email text,
  language text not null default 'vi',
  notes text,
  created_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  guest_id uuid references public.guests(id) on delete set null,
  channel text not null check (channel in ('web','zalo','messenger','whatsapp','instagram','telegram','voice')),
  external_user_id text not null,
  mode text not null default 'ai' check (mode in ('ai','human')),
  assigned_to uuid references auth.users(id) on delete set null,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  unique (property_id, channel, external_user_id)
);

create table public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('guest','ai','staff','tool')),
  content text not null default '',
  tool_name text,
  tool_payload jsonb,
  created_at timestamptz not null default now()
);
create index messages_conversation_created_idx on public.messages(conversation_id, created_at);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  code text not null unique,
  guest_id uuid references public.guests(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  source text not null check (source in ('ai_chat','ai_voice','staff','web_form')),
  status text not null default 'pending_payment' check (status in ('pending_payment','confirmed','checked_in','checked_out','cancelled','expired')),
  check_in date not null,
  check_out date not null,
  adults integer not null check (adults > 0),
  children integer not null default 0 check (children >= 0),
  subtotal bigint not null check (subtotal >= 0),
  discount bigint not null default 0 check (discount >= 0),
  total bigint not null check (total >= 0),
  hold_expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (check_out > check_in),
  check (total = subtotal - discount)
);

create table public.reservation_rooms (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  room_id uuid not null references public.rooms(id) on delete restrict,
  stay daterange not null,
  price_total bigint not null check (price_total >= 0),
  active boolean not null default true,
  check (not isempty(stay)),
  exclude using gist (room_id with =, stay with &&) where (active)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  provider text not null check (provider in ('payos','vnpay','momo','stripe','cash')),
  provider_order_id text not null,
  amount bigint not null check (amount >= 0),
  status text not null default 'pending' check (status in ('pending','paid','failed','refunded','expired')),
  checkout_url text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, provider_order_id)
);

create table public.webhook_events (
  provider text not null,
  event_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

create table public.kb_chunks (
  id bigint generated always as identity primary key,
  property_id uuid not null references public.properties(id) on delete cascade,
  source text not null,
  content text not null,
  embedding vector(1536)
);
create index kb_chunks_embedding_hnsw on public.kb_chunks using hnsw (embedding vector_cosine_ops);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  price bigint not null check (price >= 0),
  unit text not null,
  is_active boolean not null default true
);

create table public.reservation_services (
  reservation_id uuid not null references public.reservations(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_price bigint not null check (unit_price >= 0),
  primary key (reservation_id, service_id)
);

-- Keep room inventory claims aligned when a booking status changes or a room
-- claim is added/edited. Date ranges are [check-in, check-out), so adjacent stays fit.
create function public.sync_reservation_room_active() returns trigger
language plpgsql set search_path = public as $$
declare v_status text;
begin
  if tg_table_name = 'reservations' then
    update public.reservation_rooms
       set active = (new.status in ('pending_payment','confirmed','checked_in'))
     where reservation_id = new.id;
    return new;
  end if;
  select status into v_status from public.reservations where id = new.reservation_id;
  if not found then raise exception 'Reservation % does not exist', new.reservation_id; end if;
  new.active := (v_status in ('pending_payment','confirmed','checked_in'));
  return new;
end $$;
create trigger reservations_sync_room_active after update of status on public.reservations
for each row execute function public.sync_reservation_room_active();
create trigger reservation_rooms_sync_active before insert or update of reservation_id, active on public.reservation_rooms
for each row execute function public.sync_reservation_room_active();

create function public.expire_holds() returns integer
language plpgsql set search_path = public as $$
declare v_count integer;
begin
  update public.reservations
     set status = 'expired'
   where status = 'pending_payment' and hold_expires_at < now();
  get diagnostics v_count = row_count;
  -- The status trigger above also releases claims; this explicit update makes
  -- the function robust if the trigger is temporarily disabled during maintenance.
  update public.reservation_rooms rr set active = false
    from public.reservations r
   where rr.reservation_id = r.id and r.status = 'expired' and rr.active;
  return v_count;
end $$;

-- RLS: property staff can read/write rows belonging to their property. The
-- auth.uid() API and auth.users table below are Supabase-only.
create function public.is_property_member(p_property_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.property_members pm
                 where pm.property_id = p_property_id and pm.user_id = auth.uid())
$$;
revoke all on function public.is_property_member(uuid) from public;
grant execute on function public.is_property_member(uuid) to authenticated;

alter table public.properties enable row level security;
alter table public.property_members enable row level security;
alter table public.room_types enable row level security;
alter table public.rooms enable row level security;
alter table public.room_type_media enable row level security;
alter table public.rate_calendar enable row level security;
alter table public.guests enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.reservations enable row level security;
alter table public.reservation_rooms enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;
alter table public.kb_chunks enable row level security;
alter table public.services enable row level security;
alter table public.reservation_services enable row level security;

create policy properties_staff_all on public.properties for all to authenticated
 using (public.is_property_member(id)) with check (public.is_property_member(id));
create policy property_members_staff_all on public.property_members for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy room_types_staff_all on public.room_types for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy rooms_staff_all on public.rooms for all to authenticated
 using (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)))
 with check (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)));
create policy room_type_media_staff_all on public.room_type_media for all to authenticated
 using (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)))
 with check (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)));
create policy rate_calendar_staff_all on public.rate_calendar for all to authenticated
 using (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)))
 with check (exists (select 1 from public.room_types rt where rt.id = room_type_id and public.is_property_member(rt.property_id)));
create policy guests_staff_all on public.guests for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy conversations_staff_all on public.conversations for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy messages_staff_all on public.messages for all to authenticated
 using (exists (select 1 from public.conversations c where c.id = conversation_id and public.is_property_member(c.property_id)))
 with check (exists (select 1 from public.conversations c where c.id = conversation_id and public.is_property_member(c.property_id)));
create policy reservations_staff_all on public.reservations for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy reservation_rooms_staff_all on public.reservation_rooms for all to authenticated
 using (exists (select 1 from public.reservations r where r.id = reservation_id and public.is_property_member(r.property_id)))
 with check (exists (select 1 from public.reservations r where r.id = reservation_id and public.is_property_member(r.property_id)));
create policy payments_staff_all on public.payments for all to authenticated
 using (exists (select 1 from public.reservations r where r.id = reservation_id and public.is_property_member(r.property_id)))
 with check (exists (select 1 from public.reservations r where r.id = reservation_id and public.is_property_member(r.property_id)));
create policy webhook_events_staff_all on public.webhook_events for all to authenticated using (false) with check (false);
create policy kb_chunks_staff_all on public.kb_chunks for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy services_staff_all on public.services for all to authenticated
 using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy reservation_services_staff_all on public.reservation_services for all to authenticated
 using (exists (select 1 from public.reservations r join public.services s on s.id = service_id
               where r.id = reservation_id and r.property_id = s.property_id and public.is_property_member(r.property_id)))
 with check (exists (select 1 from public.reservations r join public.services s on s.id = service_id
                     where r.id = reservation_id and r.property_id = s.property_id and public.is_property_member(r.property_id)));

commit;
