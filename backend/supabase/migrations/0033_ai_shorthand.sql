-- Chữ viết tắt / viết sai AI tự học được từ tin khách ("hok" = không, "cf" = cà phê…): dùng lại cho mọi khách sau.
create table if not exists public.ai_shorthand (
  id bigint generated always as identity primary key,
  property_id uuid not null references public.properties(id) on delete cascade,
  term text not null,
  meaning text not null,
  example text,
  created_at timestamptz not null default now(),
  unique (property_id, term)
);
alter table public.ai_shorthand enable row level security;
