begin;
-- "📌 Ghi chú & lưu ý" do lễ tân ghi trong panel Tích hợp ChatOST (AI không tự viết vào đây)
alter table public.guest_profiles add column if not exists notes text;
commit;
