begin;
alter table public.conversations drop constraint if exists conversations_mode_check;
alter table public.conversations add constraint conversations_mode_check check (mode in ('ai','human','review'));
alter table public.messages drop constraint if exists messages_delivery_status_check;
alter table public.messages add constraint messages_delivery_status_check check (delivery_status in ('queued','sent','delivered','read','failed','draft'));
create table public.review_pairs (
 id bigserial primary key, property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 guest_message_id bigint references public.messages(id) on delete set null,
 guest_text text not null, ai_draft text not null, staff_text text not null,
 edited boolean not null, created_at timestamptz not null default now()
);
create table public.open_questions (
 id bigserial primary key, property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 question text not null, topic text not null, status text not null default 'open' check(status in ('open','answered')),
 answer text, created_at timestamptz not null default now(), answered_at timestamptz
);
create index open_questions_property_status_idx on public.open_questions(property_id,status,created_at desc);
alter table public.review_pairs enable row level security;
create policy review_pairs_staff_all on public.review_pairs for all to authenticated
  using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
alter table public.open_questions enable row level security;
create policy open_questions_staff_all on public.open_questions for all to authenticated
  using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
commit;
