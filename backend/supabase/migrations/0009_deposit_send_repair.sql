begin;
alter table public.payments add column if not exists deposit_sent_at timestamptz;
alter table public.payments add column if not exists deposit_sending_at timestamptz;
commit;
