-- AirValet v2-F — family on the ticket, PHASE 1 (owner 2026-12-09, RESUMO_TDAH #11: "vamos fazer").
-- review/familia.md items 3, 4 and 5: "Traveling with" on the check-in, delivery to a listed traveler (name + photo ID),
-- and the manifest's "Same family" button adding that traveler. NOT APPLIED. Waits for the owner.
-- Until it is applied the app hides every family control and works exactly as v269 (it probes
-- airvalet_car_travelers_active; 404 / PGRST202 = not installed).
--
-- Phase 1 only. NOT here (phase 2, needs another OK): the Makers robot following a traveler, TV / alerts / Welcome back
-- with a group, two cars of one family (party_id), HMAC(PNR). No SMS changes.
--
-- Privacy (BRIEF rule 10 + owner 12/09):
--   * name only (no phone, no birth date, no booking data); nothing is ever texted to a traveler;
--   * names never reach SMS, the TV, the tags or the valet pass: the table is closed (RLS on, no grants) and is read only
--     through the RPCs below, which require an ops role (ADMIN / IPAD_OPS / IPHONE_OPS / MANAGER; TV_ONLY and anon refused);
--   * the names disappear 30 days after the delivery: the list rows AND the name on the release record of a car given to
--     a traveler (released_to_kind = 'TRAVELER'). The app writes the activity log WITHOUT the traveler's name.
--
-- Additive: 1 table, 3 RPCs, 1 purge function + daily job, 1 new trigger. Two existing objects are REPLACED (same rules +
-- one exception each), and the rollback restores them exactly as in 20261104:
--   * passengers_pickup_auth_check: released_to_kind also accepts 'TRAVELER';
--   * airvalet_pickup_stamp(): the purge (and only the purge) may blank a TRAVELER name on a delivered car.
-- Tested on a throw-away local Postgres 17 (scratchpad v2/implF/pg); never on production.
-- Rollback: 20261173_airvalet_car_travelers_rollback.sql

begin;
set local lock_timeout = '5s';

-- ── 1. Who travels with the car ──
create table if not exists public.airvalet_car_travelers (
  id           bigserial primary key,
  passenger_id bigint not null references public.passengers(id) on delete cascade,
  name         text   not null check (char_length(btrim(name)) between 3 and 80 and name = upper(name)),
  source       text   not null default 'TYPED'
               check (source in ('SAME_SURNAME_FLIGHT', 'MANIFEST_FAMILY', 'TYPED')),
  may_pick_up  boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   text,                                  -- from the JWT inside the RPC, never from the device
  unique (passenger_id, name)
);
create index if not exists airvalet_car_travelers_pid on public.airvalet_car_travelers (passenger_id);
alter table public.airvalet_car_travelers enable row level security;
revoke all on table public.airvalet_car_travelers from public, anon, authenticated;
revoke all on sequence public.airvalet_car_travelers_id_seq from public, anon, authenticated;

-- Replaces the whole list of one car (max 8 names). Names kept keep their may_pick_up. Car must still be with us.
create or replace function public.airvalet_car_travelers_set(p_passenger_id bigint, p_names text[], p_sources text[] default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_who text := nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), '');
  v_names text[];
begin
  perform public.airvalet_portal_require_ops();
  select coalesce(array_agg(x), '{}') into v_names from (
    select distinct upper(regexp_replace(btrim(n), '\s+', ' ', 'g')) x from unnest(coalesce(p_names, '{}')) n
     where char_length(btrim(coalesce(n, ''))) between 3 and 80) s;
  if coalesce(array_length(v_names, 1), 0) > 8 then return jsonb_build_object('result', 'TOO_MANY'); end if;
  if not exists (select 1 from public.passengers p where p.id = p_passenger_id and p.status in ('PENDING', 'NO DATE')) then
    return jsonb_build_object('result', 'NOT_ACTIVE'); end if;
  delete from public.airvalet_car_travelers t where t.passenger_id = p_passenger_id and not (t.name = any (v_names));
  insert into public.airvalet_car_travelers (passenger_id, name, source, created_by)
  select p_passenger_id, upper(regexp_replace(btrim(n.x), '\s+', ' ', 'g')),
         case when p_sources[n.i] in ('SAME_SURNAME_FLIGHT', 'MANIFEST_FAMILY', 'TYPED') then p_sources[n.i] else 'TYPED' end, v_who
    from unnest(coalesce(p_names, '{}')) with ordinality n(x, i)
   where char_length(btrim(coalesce(n.x, ''))) between 3 and 80
  on conflict (passenger_id, name) do nothing;
  return jsonb_build_object('result', 'OK', 'n', (select count(*) from public.airvalet_car_travelers t where t.passenger_id = p_passenger_id));
end $$;

-- Adds one name (the manifest's "Same family" button). Never removes anything.
create or replace function public.airvalet_car_travelers_add(p_passenger_id bigint, p_name text, p_source text default 'TYPED')
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_who text := nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), ''); v_name text := upper(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
begin
  perform public.airvalet_portal_require_ops();
  if char_length(v_name) not between 3 and 80 then return jsonb_build_object('result', 'BAD_NAME'); end if;
  if not exists (select 1 from public.passengers p where p.id = p_passenger_id and p.status in ('PENDING', 'NO DATE')) then
    return jsonb_build_object('result', 'NOT_ACTIVE'); end if;
  if (select count(*) from public.airvalet_car_travelers t where t.passenger_id = p_passenger_id and t.name <> v_name) >= 8 then
    return jsonb_build_object('result', 'TOO_MANY'); end if;
  insert into public.airvalet_car_travelers (passenger_id, name, source, created_by)
  values (p_passenger_id, v_name, case when p_source in ('SAME_SURNAME_FLIGHT', 'MANIFEST_FAMILY', 'TYPED') then p_source else 'TYPED' end, v_who)
  on conflict (passenger_id, name) do nothing;
  return jsonb_build_object('result', 'OK');
end $$;

-- The lists of the cars with us (and delivered in the last 2 days). The app joins them to its rows by passenger_id.
create or replace function public.airvalet_car_travelers_active()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform public.airvalet_portal_require_ops();
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'pid', t.passenger_id, 'name', t.name,
            'source', t.source, 'may', t.may_pick_up) order by t.passenger_id, t.id)
     from public.airvalet_car_travelers t join public.passengers p on p.id = t.passenger_id
    where p.status in ('PENDING', 'NO DATE')
       or (p.status = 'DELIVERED' and p.checkout_date > now() - interval '2 days')), '[]'::jsonb);
end $$;

revoke all on function public.airvalet_car_travelers_set(bigint, text[], text[]) from public, anon;
revoke all on function public.airvalet_car_travelers_add(bigint, text, text) from public, anon;
revoke all on function public.airvalet_car_travelers_active() from public, anon;
grant execute on function public.airvalet_car_travelers_set(bigint, text[], text[]) to authenticated;
grant execute on function public.airvalet_car_travelers_add(bigint, text, text) to authenticated;
grant execute on function public.airvalet_car_travelers_active() to authenticated;

-- ── 2. Delivery to a listed traveler: released_to_kind = 'TRAVELER' ──
alter table public.passengers drop constraint if exists passengers_pickup_auth_check;
alter table public.passengers add constraint passengers_pickup_auth_check check (
  (pickup_auth_name is null or length(pickup_auth_name) between 1 and 80)
  and (pickup_auth_phone is null or pickup_auth_phone ~ '^[0-9]{10}$')
  and (pickup_auth_location is null or length(pickup_auth_location) <= 40)
  and (pickup_auth_notes is null or length(pickup_auth_notes) <= 500)
  and (released_to_kind is null or released_to_kind in ('GUEST', 'AUTHORIZED', 'TRAVELER'))
  and (released_to_name is null or length(released_to_name) <= 80));

-- A car given to a traveler needs: that name on the car's list (may_pick_up) and the photo ID checked.
-- security definer: the list is closed to the app's role; the trigger only reads it (local test 12/09 caught this).
create or replace function public.airvalet_traveler_release_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'DELIVERED' and (tg_op = 'INSERT' or old.status is distinct from 'DELIVERED')
     and new.released_to_kind = 'TRAVELER' then
    if coalesce(new.released_id_checked, false) = false
       or not exists (select 1 from public.airvalet_car_travelers t
                       where t.passenger_id = new.id and t.may_pick_up
                         and t.name = upper(btrim(coalesce(new.released_to_name, '')))) then
      raise exception 'TRAVELER_PICKUP_ID_REQUIRED: choose a listed traveler and check the photo ID'
        using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.airvalet_traveler_release_guard() from public;
drop trigger if exists airvalet_traveler_release_guard on public.passengers;
create trigger airvalet_traveler_release_guard
  before insert or update of status on public.passengers
  for each row execute function public.airvalet_traveler_release_guard();

-- 20261104's stamp, unchanged except the first block: while the purge below runs (transaction-local setting set by that
-- function, which runs as the owner — an app session, role authenticated/anon, never passes), a delivered car given to a
-- TRAVELER may have released_to_name blanked; who released it and when
-- are kept. Every other change of the release record of a delivered car is still refused.
create or replace function public.airvalet_pickup_stamp()
returns trigger language plpgsql set search_path = '' as $$
declare v_who text := nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), '');
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('airvalet.travelers_purge', true), '') = 'on'
     and current_user not in ('authenticated', 'anon')   -- never an app session, even if it set the flag itself
     and old.status = 'DELIVERED' and new.status = 'DELIVERED' and old.released_to_kind = 'TRAVELER'
     and new.released_to_name is null
     and new.released_to_kind is not distinct from old.released_to_kind
     and new.released_id_checked is not distinct from old.released_id_checked then
    new.pickup_auth_by := old.pickup_auth_by; new.pickup_auth_at := old.pickup_auth_at;
    new.released_by := old.released_by; new.released_at := old.released_at;
    return new;
  end if;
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

-- ── 3. Retention: traveler names gone 30 days after the car left ──
create or replace function public.airvalet_car_travelers_purge()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_list int; v_rel int;
begin
  delete from public.airvalet_car_travelers t using public.passengers p
   where p.id = t.passenger_id and p.status in ('DELIVERED', 'ARCHIVED')
     -- the day the car left: checkout (delivered); archived_at / updated_at only if those columns exist (read through
     -- to_jsonb, so a missing column is just null); check-in as the last resort
     and coalesce(p.checkout_date::timestamptz, nullif(to_jsonb(p) ->> 'archived_at', '')::timestamptz,
                  nullif(to_jsonb(p) ->> 'updated_at', '')::timestamptz, p.checkin_date::timestamptz) < now() - interval '30 days';
  get diagnostics v_list = row_count;
  perform set_config('airvalet.travelers_purge', 'on', true);
  update public.passengers set released_to_name = null
   where status = 'DELIVERED' and released_to_kind = 'TRAVELER' and released_to_name is not null
     and coalesce(checkout_date::timestamptz, released_at, now()) < now() - interval '30 days';
  get diagnostics v_rel = row_count;
  perform set_config('airvalet.travelers_purge', 'off', true);
  return jsonb_build_object('list_rows', v_list, 'release_names', v_rel);
end $$;
revoke all on function public.airvalet_car_travelers_purge() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'airvalet-car-travelers-purge';
select cron.schedule('airvalet-car-travelers-purge', '20 3 * * *', $$select public.airvalet_car_travelers_purge()$$);

commit;
