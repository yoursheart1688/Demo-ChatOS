-- Tài khoản nhân viên đăng nhập bằng email + mật khẩu (thay cho mã nhân viên trên màn đăng nhập).
-- Mật khẩu chỉ lưu dạng băm scrypt; phiên đăng nhập chỉ lưu sha256 của mã phiên.
create table if not exists public.staff_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  display_name text,
  created_at timestamptz not null default now()
);
create table if not exists public.staff_sessions (
  token_hash text primary key,
  user_id uuid not null references public.staff_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists staff_sessions_user_idx on public.staff_sessions(user_id);
alter table public.staff_users enable row level security;
alter table public.staff_sessions enable row level security;
insert into public.staff_users(email,password_hash,display_name) values
  ('dang@yourshearth.com','scrypt$16384$0uiLD3CwcvERyAWXHnIPRw$OlxqVBWDpyp6_IyD4p7xPL1fK8xe69Iyp1Cqo7-ofr5zB27vCgAWLT74t_9gs-LMPCkYOpUQSuoQjCqIT_ZnxA','Đăng'),
  ('thanh@yourshearth.com','scrypt$16384$yqFOon_6xO5tTOKuX7O55A$P1uF3RUig_TmhfWCBnEzvfT_un2v570qLopGhiobOkVmMhAX-pLAD4k_9BbcKyeTZJXq80xfY3f3qtup1v3qfQ','Thanh')
on conflict (email) do nothing;
