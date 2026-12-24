begin;
alter table public.agreements add column if not exists html_sha256 text;
alter table public.agreements add column if not exists accepted_user_agent text;
commit;
