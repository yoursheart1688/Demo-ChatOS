begin;
-- Câu trả lời mẫu do lễ tân tự tạo (nút "⋯" ở panel Tích hợp ChatOST)
create table public.quick_replies (
 id bigserial primary key,
 property_id uuid not null references public.properties(id) on delete cascade,
 title text not null,
 text text not null,
 created_at timestamptz not null default now()
);
create index quick_replies_property_idx on public.quick_replies(property_id,created_at);
alter table public.quick_replies enable row level security;
create policy quick_replies_staff_all on public.quick_replies for all to authenticated
  using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
commit;
