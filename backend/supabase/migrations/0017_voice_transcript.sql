begin;
-- Lời chép (speech-to-text) của tin nhắn thoại; được tạo khi lễ tân bấm "✦ Tích hợp"
alter table public.messages add column if not exists transcript text;
commit;
