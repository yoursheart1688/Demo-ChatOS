begin;
alter table public.payments add column if not exists deposit_image_url text;
commit;
