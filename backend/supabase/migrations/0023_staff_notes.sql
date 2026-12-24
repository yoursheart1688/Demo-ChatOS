-- Ghi chú nội bộ (role 'note'): chỉ nhân viên thấy trong inbox; không gửi cho khách, không đưa vào lịch sử AI.
alter table public.messages drop constraint if exists messages_role_check;
alter table public.messages add constraint messages_role_check check (role in ('guest','ai','staff','tool','note'));
