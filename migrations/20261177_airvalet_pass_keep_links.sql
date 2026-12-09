-- 20261177 — AirValet: a new pass link never kills the one the guest already has.
-- Owner 2026-12-09 ("opção 1 no PASS"): a guest who replies PASS (check-in text, return check, the planned
-- 1 h-before text), maybe twice, keeps the link already in hand. Until now airvalet_pass_mint revoked every
-- active link ('rotated') and airvalet_pass_links_one_active allowed only one: 182 of 459 links were rotated.
--
-- Now:
--   * up to 3 active links per passenger; a 4th mint revokes one ('rotated'): a link never opened goes before
--     one the guest opened, then the oldest (critic 12/09: never push out the only link that works);
--   * mint keeps the passenger row lock (FOR UPDATE), so two mints for the same guest never race past the cap
--     (mint is the only writer that inserts into airvalet_pass_links);
--   * unchanged, already per passenger (every active link): DELIVERED → expires_at now() + 7 days, ARCHIVED →
--     'archived', phone changed → 'phone_changed', staff "revoke" (airvalet_pass_revoke) → 'staff';
--   * trigger airvalet_pass_on_passenger_change, back to PENDING / NO DATE: expires_at null only on links still
--     valid (critic 12/09: a link that already expired is not revived);
--   * view airvalet_sms_pass_status (Inbox "pass opened / seen"): ONE row per passenger again, aggregated over the
--     active links (same columns + opened, link_count), so a fresh unopened link never hides that the guest
--     opened an older one;
--   * unchanged: resolve / view look a link up by its token hash, so 2–3 active links all open the pass;
--   * airvalet_pass_restore_after_failed_send (the SMS with the new link was not sent): the new link is revoked
--     ('send_failed') and, if this mint pushed one out, that one comes back.
-- Rollback: 20261177_airvalet_pass_keep_links_rollback.sql (keeps the newest active link per passenger).

begin;

drop index if exists public.airvalet_pass_links_one_active;
create index if not exists airvalet_pass_links_active_by_passenger
  on public.airvalet_pass_links (passenger_id, created_at desc, id desc) where revoked_at is null;

create or replace function public.airvalet_pass_mint(p_passenger_id bigint)
 returns text
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  c_max_active constant int := 3;   -- owner 2026-12-09: a new link never kills the one in hand
  v_status text;
  v_token  text;
  v_new_id bigint;
begin
  -- The row lock serializes every mint of this passenger (the cap below relies on it).
  select p.status into v_status from public.passengers p where p.id = p_passenger_id for update;
  if not found or v_status not in ('PENDING', 'NO DATE', 'DELIVERED') then return null; end if;
  -- Only tickets enrolled in the Twilio program (new check-ins) get a link.
  if not exists (select 1 from public.airvalet_sms_enrollments e where e.passenger_id = p_passenger_id) then return null; end if;
  loop
    v_token := public.airvalet_pass_new_token();
    begin
      insert into public.airvalet_pass_links (token_hash, passenger_id, expires_at)
      values (extensions.digest(v_token, 'sha256'), p_passenger_id,
              case when v_status = 'DELIVERED' then now() + interval '7 days' end)
      returning id into v_new_id;
      exit;
    exception when unique_violation then
      null; -- 2^-101 collision: draw again
    end;
  end loop;
  -- Keep the new link + the best c_max_active - 1 others: links the guest opened first, then the newest.
  -- revoked_at = now() = the new link's created_at: airvalet_pass_restore_after_failed_send finds the link
  -- this mint pushed out.
  update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'rotated'
   where l.passenger_id = p_passenger_id and l.revoked_at is null and l.id <> v_new_id
     and l.id not in (select k.id from public.airvalet_pass_links k
                       where k.passenger_id = p_passenger_id and k.revoked_at is null and k.id <> v_new_id
                       order by (k.first_opened_at is not null) desc, k.created_at desc, k.id desc
                       limit c_max_active - 1);
  return v_token;
end;
$function$;

create or replace function public.airvalet_pass_restore_after_failed_send(p_passenger_id bigint, p_token text)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_new public.airvalet_pass_links%rowtype; v_old_id bigint;
begin
  perform 1 from public.passengers p where p.id = p_passenger_id for update;   -- same lock as mint
  select * into v_new from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.token_hash = extensions.digest(p_token, 'sha256') and l.revoked_at is null
   for update;
  if not found then return false; end if;
  -- The link this mint pushed out (only when the guest already had 3).
  select l.id into v_old_id from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.id <> v_new.id and l.revoke_reason = 'rotated' and l.revoked_at = v_new.created_at
   order by l.id desc limit 1 for update;
  update public.airvalet_pass_links set revoked_at = now(), revoke_reason = 'send_failed' where id = v_new.id;
  if v_old_id is null then return false; end if;
  update public.airvalet_pass_links set revoked_at = null, revoke_reason = null where id = v_old_id
     and (expires_at is null or expires_at > now());
  return found;
end $function$;

-- Production body of 2026-12-09, with one change: reopening clears expires_at only on links still valid.
create or replace function public.airvalet_pass_on_passenger_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if new.status = 'DELIVERED' and old.status is distinct from 'DELIVERED' then
    update public.airvalet_pass_links l
       set expires_at = now() + interval '7 days'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if old.status = 'DELIVERED' and new.status in ('PENDING', 'NO DATE') then
    update public.airvalet_pass_links l set expires_at = null
     where l.passenger_id = new.id and l.revoked_at is null
       and (l.expires_at is null or l.expires_at > now());   -- 20261177: an expired link stays expired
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

-- Inbox / passenger panel: ONE row per passenger, aggregated over the active links, never a hash.
-- Same columns as before (app compatible), plus opened / link_count at the end.
--   created_at = the newest link; expires_at = null while any link has no expiry, else the latest;
--   first_opened_at = earliest open of any active link; last_opened_at = latest; open_count = total;
--   active = any active link still valid; opened = any active link opened; link_count = active links.
create or replace view public.airvalet_sms_pass_status with (security_invoker = true) as
select l.passenger_id,
       max(l.created_at) as created_at,
       case when bool_or(l.expires_at is null) then null else max(l.expires_at) end as expires_at,
       min(l.first_opened_at) as first_opened_at,
       max(l.last_opened_at) as last_opened_at,
       sum(l.open_count)::int as open_count,
       bool_or(l.expires_at is null or now() < l.expires_at) as active,
       bool_or(l.first_opened_at is not null) as opened,
       count(*)::int as link_count
  from public.airvalet_pass_links l
 where l.revoked_at is null
 group by l.passenger_id;
revoke all on public.airvalet_sms_pass_status from public, anon, authenticated;
grant select on public.airvalet_sms_pass_status to authenticated, service_role;

revoke all on function public.airvalet_pass_mint(bigint) from public, anon, authenticated;
revoke all on function public.airvalet_pass_restore_after_failed_send(bigint, text) from public, anon, authenticated;
grant execute on function public.airvalet_pass_mint(bigint) to service_role;
grant execute on function public.airvalet_pass_restore_after_failed_send(bigint, text) to service_role;

commit;
