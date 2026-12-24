-- Stay dates shown under "Quốc gia" in the Tích Hợp ChatOST panel (staff can edit; prefilled from the reservation).
begin;
alter table public.guest_profiles add column if not exists check_in_date date;
alter table public.guest_profiles add column if not exists check_out_date date;
alter table public.guest_profiles drop constraint if exists guest_profiles_stay_dates_check;
alter table public.guest_profiles add constraint guest_profiles_stay_dates_check
  check (check_in_date is null or check_out_date is null or check_out_date > check_in_date);
commit;
