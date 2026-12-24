-- Micro-service, mỗi service một cơ sở dữ liệu riêng (giai đoạn 1: mỗi service một schema riêng trong cùng Postgres).
-- Service chỉ đọc ghi bảng trong schema của mình; cần dữ liệu service khác thì gọi hàm ở index.ts của service đó.
-- Bảng của bản khách sạn cũ (phòng, đặt phòng, thanh toán payOS…) giữ ở schema public.
create schema if not exists svc_auth;
create schema if not exists svc_shop;
create schema if not exists svc_order;
create schema if not exists svc_booking;
create schema if not exists svc_inbox;
create schema if not exists svc_customer;
create schema if not exists svc_channel;
create schema if not exists svc_ai;

alter table public.staff_users set schema svc_auth;
alter table public.staff_sessions set schema svc_auth;
alter table public.properties set schema svc_shop;
alter table public.menu_items set schema svc_shop;
alter table public.orders set schema svc_order;
alter table public.dining_tables set schema svc_booking;
alter table public.table_bookings set schema svc_booking;
alter table public.conversations set schema svc_inbox;
alter table public.messages set schema svc_inbox;
alter table public.conversation_summaries set schema svc_inbox;
alter table public.quick_replies set schema svc_inbox;
alter table public.media_files set schema svc_inbox;
alter table public.guest_profiles set schema svc_customer;
alter table public.guest_companions set schema svc_customer; -- người đi cùng + ảnh giấy tờ: dữ liệu khách
alter table public.private_files set schema svc_customer;
alter table public.channel_accounts set schema svc_channel;
alter table public.kb_chunks set schema svc_ai;
alter table public.open_questions set schema svc_ai;
alter table public.ai_shorthand set schema svc_ai;
alter table public.review_pairs set schema svc_ai;

-- Hàm cũ của bản khách sạn đọc bảng properties theo search_path=public → trỏ sang chỗ mới.
create or replace function public.enforce_reservation_discount() returns trigger
language plpgsql set search_path=public as $$
declare v_max numeric(4,2);
begin
 select max_discount_pct into v_max from svc_shop.properties where id=new.property_id;
 if new.discount > floor(new.subtotal * v_max / 100) then raise exception 'DISCOUNT_EXCEEDS_MAX'; end if;
 return new;
end $$;
