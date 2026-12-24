-- Tài khoản nhân viên đăng nhập bằng username + mật khẩu (không mở đăng ký công khai).
-- Tương thích dữ liệu cũ: username được tạo từ phần trước @ của email hiện có.
-- Tên bị trùng được gắn hậu tố theo UUID để luôn duy nhất, nhưng vẫn nằm trong giới hạn 80 ký tự của API.
alter table svc_auth.staff_users add column if not exists username text;

with candidates as (
  select
    id,
    coalesce(
      nullif(lower(regexp_replace(split_part(email, '@', 1), '[^a-z0-9._-]+', '-', 'g')), ''),
      'staff'
    ) as base_username,
    row_number() over (
      partition by lower(left(coalesce(
        nullif(lower(regexp_replace(split_part(email, '@', 1), '[^a-z0-9._-]+', '-', 'g')), ''),
        'staff'
      ), 80))
      order by created_at, id
    ) as duplicate_number
  from svc_auth.staff_users
  where username is null or btrim(username) = ''
), resolved as (
  select
    candidates.id,
    case
      when char_length(candidates.base_username) <= 80
        and candidates.duplicate_number = 1 and not exists (
        select 1
        from svc_auth.staff_users as existing
        where existing.id <> candidates.id
          and existing.username is not null
          and btrim(existing.username) <> ''
          and lower(existing.username) = lower(candidates.base_username)
      ) then candidates.base_username
      else left(candidates.base_username, 43) || '-' || replace(candidates.id::text, '-', '')
    end as username
  from candidates
)
update svc_auth.staff_users as staff
set username = resolved.username
from resolved
where staff.id = resolved.id;

alter table svc_auth.staff_users alter column username set not null;
create unique index if not exists staff_users_username_lower_uidx
  on svc_auth.staff_users (lower(username));
