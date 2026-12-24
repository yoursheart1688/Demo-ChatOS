-- Outbox delivery must never be marked published when no consumer accepted the event.
begin;

alter table svc_platform.outbox_events
  add column if not exists max_attempts integer not null default 12,
  add column if not exists dead_at timestamptz;

alter table svc_platform.outbox_events
  drop constraint if exists outbox_events_max_attempts_check;
alter table svc_platform.outbox_events
  add constraint outbox_events_max_attempts_check check (max_attempts between 1 and 50);

create index if not exists outbox_ready_idx
  on svc_platform.outbox_events(available_at, id)
  where published_at is null and dead_at is null;

commit;
