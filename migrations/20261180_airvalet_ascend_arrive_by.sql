-- 20261180 (owner 12/11): Ascend asks the team to be there at a set time (e.g. 6:45 AM for the 8:00 AM Freeport).
-- airvalet_ascend_flights.arrive_by (null = as before). When set: TOMORROW line says "be there by", reminders go
-- 1 h and 30 min before arrive_by instead of 2 h / 1 h before take-off. The robot's sync never touches arrive_by.
-- Rollback: 20261180_airvalet_ascend_arrive_by_rollback.sql
alter table public.airvalet_ascend_flights add column if not exists arrive_by time;

create or replace function public.airvalet_ascend_claim(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_et timestamp := p_now at time zone 'America/New_York'; v_today date := (p_now at time zone 'America/New_York')::date; v jsonb;
begin
  if v_et::time < time '04:30' then return '[]'::jsonb; end if;
  with fl as (
    select a.*, extract(epoch from ((a.service_date + a.dep_time) at time zone 'America/New_York' - p_now)) / 60 as mins,
           extract(epoch from ((a.service_date + coalesce(a.arrive_by, a.dep_time)) at time zone 'America/New_York' - p_now)) / 60 as mins_at
      from public.airvalet_ascend_flights a where a.service_date in (v_today, v_today + 1)
  ), tom as (
    -- The day before: from 3 PM to 9 PM (the robot reads tomorrow at 3 PM and 7 PM). A new list = a new text.
    select 'TOMORROW' kind, 'TOM:' || (v_today + 1) || ':' || md5(string_agg(flight || route || dep_time || coalesce(arrive_by::text, ''), ',' order by dep_time, flight, route)) key,
           string_agg(public.airvalet_ascend_t12(dep_time) || ' ' || dest || ', ' || pax || case when pax = 1 then ' guest' else ' guests' end
                      || case when arrive_by is not null then ' - be there by ' || public.airvalet_ascend_t12(arrive_by) else '' end, chr(10) order by dep_time, flight, route) list,
           array_agg(id) ids
      from fl where service_date = v_today + 1 and gone_at is null
     having count(*) > 0 and v_et::time between time '15:00' and time '21:00'
  ), grp as (
    select dep_time, min(mins) mins, string_agg(dest || ', ' || pax || case when pax = 1 then ' guest' else ' guests' end, chr(10) order by flight, route) list, array_agg(id) ids
      from fl where service_date = v_today and gone_at is null and went_at is null and arrive_by is null group by dep_time
  ), grpa as (
    -- Owner 12/11: Ascend asked the team to be there at a set time (arrive_by): 1 h and 30 min before THAT time.
    select dep_time, arrive_by, min(mins_at) mins_at, string_agg(dest || ', ' || pax || case when pax = 1 then ' guest' else ' guests' end, chr(10) order by flight, route) list, array_agg(id) ids
      from fl where service_date = v_today and gone_at is null and went_at is null and arrive_by is not null group by dep_time, arrive_by
  ), due as (
    select kind, key, 'Farber Parking: ASCEND TOMORROW' ||
           case when exists (select 1 from public.airvalet_ascend_texts t where t.key like 'TOM:' || (v_today + 1) || ':%' and t.key <> tom.key) then ' (updated)' else '' end
           || chr(10) || list body, ids from tom
    union all
    select 'H2', 'H2:' || v_today || ':' || dep_time, 'Farber Parking: ASCEND at ' || public.airvalet_ascend_t12(dep_time) || chr(10) || list || chr(10) || 'Leaves in 2 hours.', ids
      from grp where mins > 60.5 and mins <= 120.5
    union all
    select 'H1', 'H1:' || v_today || ':' || dep_time, 'Farber Parking: GO TO ASCEND NOW' || chr(10) || public.airvalet_ascend_t12(dep_time) || ' ' || list || chr(10)
           || 'Leaves in ' || case when mins >= 55 then '1 hour.' else greatest(1, round(mins))::text || ' min.' end, ids
      from grp where mins > 2 and mins <= 60.5
    union all
    select 'H2', 'H2:' || v_today || ':' || dep_time, 'Farber Parking: ASCEND - be there by ' || public.airvalet_ascend_t12(arrive_by) || chr(10)
           || public.airvalet_ascend_t12(dep_time) || ' ' || list || chr(10) || 'In 1 hour.', ids
      from grpa where mins_at > 30.5 and mins_at <= 60.5
    union all
    select 'H1', 'H1:' || v_today || ':' || dep_time, 'Farber Parking: GO TO ASCEND NOW' || chr(10) || 'Be there by ' || public.airvalet_ascend_t12(arrive_by) || chr(10)
           || public.airvalet_ascend_t12(dep_time) || ' ' || list, ids
      from grpa where mins_at > 2 and mins_at <= 30.5
    union all
    -- Today's flight moved after someone was already told about it.
    select 'CHANGED', 'CHG:' || id || ':' || dep_time, 'Farber Parking: ASCEND CHANGED' || chr(10) || dest || ' now ' || public.airvalet_ascend_t12(dep_time) || ' (was ' || public.airvalet_ascend_t12(prev_time) || ')', array[id]
      from fl where service_date = v_today and gone_at is null and prev_time is not null and changed_at > p_now - interval '30 minutes' and mins > 2
       and exists (select 1 from public.airvalet_ascend_texts t where fl.id = any (t.flight_ids))
    union all
    select 'GONE', 'GONE:' || id || ':' || dep_time, 'Farber Parking: ASCEND ' || public.airvalet_ascend_t12(dep_time) || ' ' || dest || ' is no longer on the Makers list.', array[id]
      from fl where service_date = v_today and gone_at > p_now - interval '30 minutes' and mins > 2
       and exists (select 1 from public.airvalet_ascend_texts t where fl.id = any (t.flight_ids))
  ), ins as (
    insert into public.airvalet_ascend_texts (key, contact_id, kind, body, flight_ids)
    select d.key, c.id, d.kind, d.body, d.ids from due d cross join public.airvalet_ascend_contacts c where c.active
    on conflict (key, contact_id) do nothing
    returning id, contact_id, body)
  select coalesce(jsonb_agg(jsonb_build_object('id', ins.id, 'phone', c.phone_e164, 'body', ins.body) order by ins.id), '[]'::jsonb) into v
    from ins join public.airvalet_ascend_contacts c on c.id = ins.contact_id;
  return v;
end $function$;
revoke all on function public.airvalet_ascend_claim(timestamptz) from public, anon, authenticated;
grant execute on function public.airvalet_ascend_claim(timestamptz) to service_role;
