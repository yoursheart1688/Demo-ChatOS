begin;
-- Lần đầu lễ tân bấm "✦ Tích hợp" (hoặc tự sửa panel): từ đó panel luôn hiện lại dữ liệu đã lưu,
-- kể cả khi tải lại trang / thoát website. Chưa có mốc này thì panel vẫn để trống (quy tắc chủ nhà).
alter table public.guest_profiles add column if not exists integrated_at timestamptz;
commit;
