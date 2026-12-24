begin;
create table if not exists public.media_files (
 token text primary key,
 property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 storage_path text not null,
 mime text not null,
 original_filename text not null,
 byte_size bigint not null,
 created_at timestamptz not null default now()
);
alter table public.media_files enable row level security;
create policy media_files_deny_authenticated on public.media_files for all to authenticated using(false) with check(false);
commit;
