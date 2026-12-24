begin;
-- Hồ sơ đã có dữ liệu do bấm "✦ Tích hợp" (AI) hoặc lễ tân sửa tay trước khi có cột integrated_at:
-- đánh dấu đã tích hợp để panel hiện lại dữ liệu cũ, không bắt lễ tân bấm lại.
-- (Ngoài 2 đường này, không nơi nào ghi filled_by / notes.)
update public.guest_profiles
   set integrated_at = coalesce(updated_at, now())
 where integrated_at is null
   and (coalesce(filled_by, '{}'::jsonb) <> '{}'::jsonb or coalesce(notes, '') <> '');
commit;
