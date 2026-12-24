begin;

create table public.channel_accounts (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  channel text not null check (channel in ('messenger','instagram','zalo')),
  external_account_id text not null,
  display_name text not null,
  access_token text,
  app_secret text,
  verify_token text,
  status text not null default 'active' check (status in ('active','disabled')),
  created_at timestamptz not null default now(),
  unique(channel, external_account_id)
);
alter table public.channel_accounts enable row level security;
create policy channel_accounts_deny_authenticated on public.channel_accounts
  for all to authenticated using (false) with check (false);

alter table public.conversations
  add column channel_account_id uuid references public.channel_accounts(id) on delete set null,
  add column guest_display_name text,
  add column guest_avatar_url text,
  add column last_message_preview text,
  add column unread_count integer not null default 0 check (unread_count >= 0),
  add column last_read_at timestamptz;
create index conversations_inbox_order_idx on public.conversations(property_id,last_message_at desc,id);

alter table public.messages
  add column direction text not null default 'in' check (direction in ('in','out')),
  add column external_message_id text,
  add column delivery_status text not null default 'sent' check (delivery_status in ('queued','sent','delivered','read','failed')),
  add column error text,
  add column attachments jsonb not null default '[]'::jsonb,
  add column sender_name text,
  add column reply_to_message_id bigint references public.messages(id) on delete set null;
create unique index messages_external_idempotency_idx
  on public.messages(conversation_id,external_message_id) where external_message_id is not null;
create index messages_inbox_order_idx on public.messages(conversation_id,created_at desc,id desc);

commit;
