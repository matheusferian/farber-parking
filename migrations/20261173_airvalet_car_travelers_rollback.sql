-- Rollback of 20261173_airvalet_car_travelers.sql (family phase 1). NOT APPLIED with it; run only to undo it.
-- Cars already delivered to a TRAVELER become 'AUTHORIZED' (the 20261104 check accepts only GUEST/AUTHORIZED); the
-- release record is a delivered car's, so the stamp is bypassed the same narrow way the purge does it.
-- After this the app hides the family controls by itself (the probe RPC is gone) and works as v269.
begin;
set local lock_timeout = '5s';
select cron.unschedule(jobid) from cron.job where jobname = 'airvalet-car-travelers-purge';

drop trigger if exists airvalet_traveler_release_guard on public.passengers;
drop function if exists public.airvalet_traveler_release_guard();

-- TRAVELER → AUTHORIZED: the stamp refuses changes to a delivered car's release record, so it is off for this one update.
alter table public.passengers disable trigger airvalet_pickup_stamp;
update public.passengers set released_to_kind = 'AUTHORIZED' where released_to_kind = 'TRAVELER';
alter table public.passengers enable trigger airvalet_pickup_stamp;

alter table public.passengers drop constraint if exists passengers_pickup_auth_check;
alter table public.passengers add constraint passengers_pickup_auth_check check (
  (pickup_auth_name is null or length(pickup_auth_name) between 1 and 80)
  and (pickup_auth_phone is null or pickup_auth_phone ~ '^[0-9]{10}$')
  and (pickup_auth_location is null or length(pickup_auth_location) <= 40)
  and (pickup_auth_notes is null or length(pickup_auth_notes) <= 500)
  and (released_to_kind is null or released_to_kind in ('GUEST', 'AUTHORIZED'))
  and (released_to_name is null or length(released_to_name) <= 80));

-- 20261104's stamp, verbatim.
create or replace function public.airvalet_pickup_stamp()
returns trigger language plpgsql set search_path = '' as $$
declare v_who text := nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), '');
begin
  if tg_op = 'UPDATE' then
    -- The release record of a delivered car is final; undo the delivery to change it.
    if old.status = 'DELIVERED' and new.status = 'DELIVERED'
       and (new.released_to_name is distinct from old.released_to_name
            or new.released_to_kind is distinct from old.released_to_kind
            or new.released_id_checked is distinct from old.released_id_checked) then
      raise exception 'RELEASE_RECORD_LOCKED: undo the delivery to change who took the car'
        using errcode = '23514';
    end if;
    -- *_by / *_at are never written by the client directly.
    new.pickup_auth_by := old.pickup_auth_by; new.pickup_auth_at := old.pickup_auth_at;
    new.released_by := old.released_by; new.released_at := old.released_at;
  end if;
  if tg_op = 'INSERT' or new.pickup_auth_name is distinct from old.pickup_auth_name
     or new.pickup_auth_phone is distinct from old.pickup_auth_phone
     or new.pickup_auth_location is distinct from old.pickup_auth_location
     or new.pickup_auth_notes is distinct from old.pickup_auth_notes then
    if new.pickup_auth_name is null then
      new.pickup_auth_by := null; new.pickup_auth_at := null;
    else
      new.pickup_auth_by := coalesce(v_who, new.pickup_auth_by); new.pickup_auth_at := now();
    end if;
  end if;
  if tg_op = 'INSERT' or new.released_to_name is distinct from old.released_to_name
     or new.released_to_kind is distinct from old.released_to_kind
     or new.released_id_checked is distinct from old.released_id_checked then
    if new.released_to_name is null and new.released_id_checked is null then
      new.released_by := null; new.released_at := null;
    else
      new.released_by := coalesce(v_who, new.released_by); new.released_at := now();
    end if;
  end if;
  return new;
end $$;
revoke all on function public.airvalet_pickup_stamp() from public;

drop function if exists public.airvalet_car_travelers_purge();
drop function if exists public.airvalet_car_travelers_set(bigint, text[], text[]);
drop function if exists public.airvalet_car_travelers_add(bigint, text, text);
drop function if exists public.airvalet_car_travelers_active();
drop table if exists public.airvalet_car_travelers;
commit;
