-- Cảm xúc khách thả (Messenger / Instagram / Zalo / khung chat web) và mốc đổi cảm xúc gần nhất
-- (khung chat web dựa vào mốc này để tải lại tin vừa được thả cảm xúc).
alter table svc_inbox.messages add column if not exists guest_reaction text;
alter table svc_inbox.messages add column if not exists reaction_at timestamptz;
