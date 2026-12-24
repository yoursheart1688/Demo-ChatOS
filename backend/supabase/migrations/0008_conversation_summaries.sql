begin;
create table if not exists public.conversation_summaries (
 conversation_id uuid primary key references public.conversations(id) on delete cascade,
 headline text not null,
 intent text not null,
 details jsonb not null default '[]'::jsonb,
 questions jsonb not null default '[]'::jsonb,
 concerns jsonb not null default '[]'::jsonb,
 next_action text not null,
 sentiment text not null check(sentiment in ('positive','neutral','negative')),
 source text not null default 'rules',
 updated_at timestamptz not null default now()
);
alter table public.conversation_summaries enable row level security;
create policy conversation_summaries_staff_all on public.conversation_summaries for all to authenticated
 using (exists(select 1 from public.conversations c where c.id=conversation_id and public.is_property_member(c.property_id)))
 with check (exists(select 1 from public.conversations c where c.id=conversation_id and public.is_property_member(c.property_id)));
commit;
