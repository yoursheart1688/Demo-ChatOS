-- AI không trả lời được / khách cần người xử lý → gắn cờ để nhân viên vào làm. Tự tắt khi nhân viên nhắn khách.
alter table public.conversations add column if not exists needs_staff_at timestamptz;
alter table public.conversations add column if not exists needs_staff_reason text;
