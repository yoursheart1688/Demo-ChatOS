-- Record which worker owns an outbox lease so a stale worker cannot acknowledge
-- or retry an event after another worker has reclaimed it.
begin;

alter table svc_platform.outbox_events
  add column if not exists locked_by text;

create index if not exists outbox_locked_by_idx
  on svc_platform.outbox_events(locked_by)
  where published_at is null and dead_at is null;

commit;
