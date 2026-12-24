begin;
alter table public.properties add column if not exists public_api_key uuid not null default gen_random_uuid() unique;
alter table public.properties add column if not exists allowed_origins text[] not null default '{}';
alter table public.properties add column if not exists payos_config jsonb;
create sequence if not exists public.payos_order_code_seq start with 100001;
alter table public.payments add column if not exists order_code bigint unique;
update public.payments set order_code=nextval('public.payos_order_code_seq') where order_code is null;
alter table public.payments alter column order_code set default nextval('public.payos_order_code_seq');
alter table public.guests alter column full_name drop not null;
create unique index if not exists guests_property_phone_unique on public.guests(property_id, phone);
alter table public.reservations drop constraint if exists reservations_status_check;
alter table public.reservations add constraint reservations_status_check check (status in ('pending_payment','confirmed','checked_in','checked_out','cancelled','expired','payment_after_expiry'));

create or replace function public.enforce_reservation_discount() returns trigger
language plpgsql set search_path=public as $$
declare v_max numeric(4,2);
begin
 select max_discount_pct into v_max from properties where id=new.property_id;
 if new.discount > floor(new.subtotal * v_max / 100) then raise exception 'DISCOUNT_EXCEEDS_MAX'; end if;
 return new;
end $$;
drop trigger if exists reservations_discount_cap on public.reservations;
create trigger reservations_discount_cap before insert or update of discount,subtotal,property_id on public.reservations
for each row execute function public.enforce_reservation_discount();

create or replace function public.hold_room_for_type(p_reservation_id uuid,p_room_type_id uuid,p_stay daterange,p_price_total bigint)
returns uuid language plpgsql set search_path=public as $$
declare v_room uuid; v_res public.reservations%rowtype;
begin
 perform public.expire_holds();
 select * into v_res from public.reservations where id=p_reservation_id for update;
 if not found then raise exception 'RESERVATION_NOT_FOUND'; end if;
 if lower(p_stay) <> v_res.check_in or upper(p_stay) <> v_res.check_out then raise exception 'STAY_MISMATCH'; end if;
 select r.id into v_room from public.rooms r where r.room_type_id=p_room_type_id and r.is_active
 and not exists(select 1 from public.reservation_rooms rr where rr.room_id=r.id and rr.active and rr.stay && p_stay)
 order by r.code for update of r skip locked limit 1;
 if v_room is null then raise exception 'NO_ROOM_AVAILABLE'; end if;
 insert into public.reservation_rooms(reservation_id,room_id,stay,price_total) values(p_reservation_id,v_room,p_stay,p_price_total);
 return v_room;
end $$;
commit;
