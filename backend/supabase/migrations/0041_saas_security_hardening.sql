-- SaaS hardening: prevent cross-workspace legacy grants, support owner invitations,
-- and disable bundled demo identities in production.
begin;

alter table svc_auth.staff_users
  add column if not exists is_demo boolean not null default false;
update svc_auth.staff_users
   set is_demo=true
 where lower(email) in ('dang@yourshearth.com','thanh@yourshearth.com');

-- Existing invitation schema originally excluded owner although the platform bootstrap
-- flow explicitly creates an owner invitation.
alter table svc_tenant.invitations drop constraint if exists invitations_role_check;
alter table svc_tenant.invitations
  add constraint invitations_role_check check (role in ('owner','admin','manager','agent','viewer'));

-- Repair a 0040 database created by an earlier build: legacy users only belonged to the
-- original default workspace. Memberships created later via invites have invited_by set
-- and are intentionally preserved.
with legacy_default as (
  select op.organization_id
    from svc_tenant.organization_properties op
    join svc_shop.properties p on p.id=op.property_id
   order by (p.slug='hostia-demo-homestay') desc, p.created_at asc
   limit 1
)
delete from svc_tenant.memberships m
 where m.role='owner'
   and m.invited_by is null
   and exists (select 1 from svc_tenant.organization_properties op where op.organization_id=m.organization_id)
   and m.organization_id not in (select organization_id from legacy_default);

-- Revoke duplicate outstanding invitations before enforcing one active invitation per email/workspace.
with ranked as (
  select id,row_number() over (partition by organization_id,lower(email) order by created_at desc,id desc) as rn
    from svc_tenant.invitations
   where accepted_at is null and revoked_at is null
)
update svc_tenant.invitations i set revoked_at=now()
  from ranked r where i.id=r.id and r.rn>1;
create unique index if not exists invitations_one_open_email_uidx
  on svc_tenant.invitations(organization_id,lower(email))
  where accepted_at is null and revoked_at is null;

commit;
