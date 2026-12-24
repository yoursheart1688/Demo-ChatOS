-- Nút "🤖 AI trả lời tiếp": lúc nhân viên gọi AI trở lại. Tin nhân viên gửi trước mốc này không còn làm AI tạm dừng.
alter table public.conversations add column if not exists ai_resumed_at timestamptz;
