-- Hosting miễn phí xoá ổ đĩa mỗi lần web ngủ → khi dùng Postgres, ảnh / tệp / tin thoại nằm ngay trong DB.
alter table public.media_files add column if not exists data bytea;
alter table public.private_files add column if not exists data bytea;
-- Supabase mở API công khai cho schema public: bảng nào chưa bật RLS thì bật. Web dùng tài khoản chủ bảng nên không bị ảnh hưởng.
do $$ declare t record; begin
 for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity and c.relowner=(select oid from pg_roles where rolname=current_user) loop
  execute format('alter table public.%I enable row level security',t.relname);
 end loop;
end $$;
