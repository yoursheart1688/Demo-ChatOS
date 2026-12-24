-- Room + number of guests in the Tích Hợp ChatOST panel, and ID photos for every accompanying guest.
begin;
alter table public.guest_profiles add column if not exists room_type_id uuid references public.room_types(id) on delete set null;
alter table public.guest_profiles add column if not exists adults integer;
alter table public.guest_profiles drop constraint if exists guest_profiles_adults_check;
alter table public.guest_profiles add constraint guest_profiles_adults_check check (adults is null or adults between 1 and 20);

-- photos of companions are stored like the main guest's (private, staff-only, 30-day retention)
alter table public.private_files drop constraint if exists private_files_kind_check;
alter table public.private_files add constraint private_files_kind_check
  check (kind in ('id_front','id_back','companion_front','companion_back'));

-- guest #2..#N of the same booking (guest #1 is the person in guest_profiles)
create table if not exists public.guest_companions (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  idx integer not null check (idx between 2 and 20),
  property_id uuid not null references public.properties(id) on delete cascade,
  id_type text not null default 'cccd' check (id_type in ('cccd','passport')),
  id_front_file_id uuid references public.private_files(id) on delete set null,
  id_back_file_id uuid references public.private_files(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, idx)
);
alter table public.guest_companions enable row level security;
drop policy if exists guest_companions_staff_all on public.guest_companions;
create policy guest_companions_staff_all on public.guest_companions for all to authenticated
  using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
commit;
