-- Menu ⋯ của từng tin nhắn: thu hồi, sửa, xoá phía nhân viên.
alter table public.messages add column if not exists recalled_at timestamptz; -- đã thu hồi (nội dung bị xoá hẳn)
alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists hidden_at timestamptz;   -- chỉ ẩn phía nhân viên, khách vẫn thấy
-- câu AI học từ tin nào: sửa/thu hồi tin thì kiến thức đã học cũng đổi theo
alter table public.kb_chunks add column if not exists source_message_id bigint references public.messages(id) on delete set null;
