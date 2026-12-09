-- Rollback of 20261177 — back to one active pass link per passenger (mint rotates).
-- Before the unique index comes back, every passenger keeps only the NEWEST active link; the older active
-- ones are revoked as 'rotated' (exactly what the old mint would have done). Those guests' older links stop
-- working: list them first (RUNBOOK step R1) if the owner wants to know who is affected.

begin;

with ranked as (
  select l.id, row_number() over (partition by l.passenger_id order by l.created_at desc, l.id desc) as rn
    from public.airvalet_pass_links l where l.revoked_at is null)
update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'rotated'
  from ranked r where r.id = l.id and r.rn > 1;

drop index if exists public.airvalet_pass_links_active_by_passenger;
create unique index if not exists airvalet_pass_links_one_active on public.airvalet_pass_links (passenger_id) where revoked_at is null;

-- Production definitions as of 2026-12-09 (pg_get_functiondef), unchanged: mint, restore, passenger trigger.
CREATE OR REPLACE FUNCTION public.airvalet_pass_mint(p_passenger_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
  v_token  text;
begin
  select p.status into v_status from public.passengers p where p.id = p_passenger_id for update;
  if not found or v_status not in ('PENDING', 'NO DATE', 'DELIVERED') then return null; end if;
  -- Only tickets enrolled in the Twilio program (new check-ins) get a link.
  if not exists (select 1 from public.airvalet_sms_enrollments e where e.passenger_id = p_passenger_id) then return null; end if;
  update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'rotated'
   where l.passenger_id = p_passenger_id and l.revoked_at is null;
  loop
    v_token := public.airvalet_pass_new_token();
    begin
      insert into public.airvalet_pass_links (token_hash, passenger_id, expires_at)
      values (extensions.digest(v_token, 'sha256'), p_passenger_id,
              case when v_status = 'DELIVERED' then now() + interval '7 days' end);
      return v_token;
    exception when unique_violation then
      null; -- 2^-101 collision: draw again
    end;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.airvalet_pass_restore_after_failed_send(p_passenger_id bigint, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_new public.airvalet_pass_links%rowtype; v_old_id bigint;
begin
  select * into v_new from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.token_hash = extensions.digest(p_token, 'sha256') and l.revoked_at is null
   for update;
  if not found then return false; end if;
  select l.id into v_old_id from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.id <> v_new.id and l.revoke_reason = 'rotated' and l.revoked_at = v_new.created_at
   order by l.id desc limit 1 for update;
  update public.airvalet_pass_links set revoked_at = now(), revoke_reason = 'rotated' where id = v_new.id;
  if v_old_id is null then return false; end if;
  update public.airvalet_pass_links set revoked_at = null, revoke_reason = null where id = v_old_id
     and (expires_at is null or expires_at > now());
  return found;
end $function$;

CREATE OR REPLACE FUNCTION public.airvalet_pass_on_passenger_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'DELIVERED' and old.status is distinct from 'DELIVERED' then
    update public.airvalet_pass_links l
       set expires_at = now() + interval '7 days'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if old.status = 'DELIVERED' and new.status in ('PENDING', 'NO DATE') then
    update public.airvalet_pass_links l set expires_at = null
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if new.status = 'ARCHIVED' and old.status is distinct from 'ARCHIVED' then
    update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'archived'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if new.phone is distinct from old.phone then
    update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'phone_changed'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  return null;
end;
$function$;

-- View back to one row per active link (20261010). opened / link_count go away, so drop + create.
drop view if exists public.airvalet_sms_pass_status;
create view public.airvalet_sms_pass_status with (security_invoker = true) as
select l.passenger_id, l.created_at, l.expires_at, l.first_opened_at, l.last_opened_at, l.open_count,
       (l.expires_at is null or now() < l.expires_at) as active
  from public.airvalet_pass_links l
 where l.revoked_at is null;
revoke all on public.airvalet_sms_pass_status from public, anon, authenticated;
grant select on public.airvalet_sms_pass_status to authenticated, service_role;
-- prod 2026-12-09 also had service_role=arwdDxtm on the view (default privileges): put it back exactly.
grant all on public.airvalet_sms_pass_status to service_role;

revoke all on function public.airvalet_pass_mint(bigint) from public, anon, authenticated;
revoke all on function public.airvalet_pass_restore_after_failed_send(bigint, text) from public, anon, authenticated;
grant execute on function public.airvalet_pass_mint(bigint) to service_role;
grant execute on function public.airvalet_pass_restore_after_failed_send(bigint, text) to service_role;

commit;
