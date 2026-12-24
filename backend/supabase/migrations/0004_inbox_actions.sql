begin;

alter table public.conversations
  add column is_pinned boolean not null default false;

commit;
