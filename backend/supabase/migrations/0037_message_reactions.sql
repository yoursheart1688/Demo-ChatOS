-- Thả cảm xúc cho từng tin nhắn (như Messenger): cảm xúc của quán cho tin đó, null = chưa thả.
alter table svc_inbox.messages add column if not exists reaction text;
