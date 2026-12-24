begin;
alter table public.properties add column if not exists bank_bin text;
alter table public.properties add column if not exists bank_account text;
alter table public.properties add column if not exists bank_account_name text;
alter table public.properties add column if not exists bank_name text;
alter table public.properties add column if not exists deposit_pct numeric(5,2) not null default 30;
alter table public.payments add column if not exists kind text not null default 'full';
alter table public.payments add constraint payments_kind_check check (kind in ('full','deposit'));
create table public.guest_profiles (
 conversation_id uuid primary key references public.conversations(id) on delete cascade,
 property_id uuid not null references public.properties(id) on delete cascade,
 full_name text, phone text, country char(2), id_type text check(id_type in ('cccd','passport')),
 id_front_file_id uuid, id_back_file_id uuid, filled_by jsonb not null default '{}'::jsonb,
 id_consent_at timestamptz, updated_at timestamptz not null default now()
);
create table public.private_files (
 id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 kind text not null check(kind in ('id_front','id_back')), mime text not null, bytes integer not null,
 storage_path text not null, sha256 text not null, created_at timestamptz not null default now(),
 delete_after timestamptz not null default now()+interval '30 days'
);
create table public.agreements (
 id uuid primary key default gen_random_uuid(), property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 reservation_id uuid references public.reservations(id) on delete set null,
 token text not null unique, status text not null default 'draft' check(status in ('draft','sent','accepted','void')),
 snapshot jsonb not null, html text not null, accepted_at timestamptz, accepted_name text, accepted_ip text,
 created_at timestamptz not null default now()
);
alter table public.guest_profiles enable row level security;
alter table public.private_files enable row level security;
alter table public.agreements enable row level security;
create policy guest_profiles_staff_all on public.guest_profiles for all to authenticated using(public.is_property_member(property_id)) with check(public.is_property_member(property_id));
create policy private_files_deny_authenticated on public.private_files for all to authenticated using(false) with check(false);
create policy agreements_deny_authenticated on public.agreements for all to authenticated using(false) with check(false);
insert into public.properties(id,name,slug,address,bank_bin,bank_account,bank_account_name,bank_name,deposit_pct)
values('10000000-0000-4000-8000-000000000001','HostIA Demo Homestay','hostia-demo-homestay','Da Lat','970436','0000000000','HOSTIA DEMO HOMESTAY','Vietcombank',30)
on conflict(slug) do update set bank_bin=excluded.bank_bin,bank_account=excluded.bank_account,bank_account_name=excluded.bank_account_name,bank_name=excluded.bank_name,deposit_pct=excluded.deposit_pct;
commit;
