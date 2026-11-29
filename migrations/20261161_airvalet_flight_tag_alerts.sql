-- Flight changed → new flight tag alert (owner 2026-11-29).
-- "eu preciso ser avisado dessas mudanças, para não ser pego de surpresa" / "preciso que apareça no iPad e
-- também enquanto não imprimir não sai o aviso".
-- Case: CHARL JORDAAN 1127-1, the Makers robot moved him DD 5:15 PM → JR 9:00 AM at 7:00 PM; the push got lost.
--
-- 1. When the Makers robot changes a car's flight/time (activity_log FLIGHT_NOTE by 'Makers robot', written by
--    makers-sync applyMoves), one OPEN alert per car is kept here: the tag the car had (was_*) and the new one.
-- 2. The app shows open alerts as a red bar on every screen (iPad kiosk, iPhone) with "Print new tag". It closes
--    ONLY when the app gets a good print of that car's flight tag (airvalet_flight_tag_alert_printed), when the
--    robot moves the car back to the tag it had, or when the car is no longer waiting (delivered/archived).
-- 3. Repeat push to the DAILY phones every 15 min, 6:00 AM–5:30 PM, until printed (staff reminders). The first
--    push is the robot's own "Flight changed" push.
-- Rollback: 20261161_airvalet_flight_tag_alerts_rollback.sql

create table if not exists public.airvalet_flight_tag_alerts (
  id bigint generated always as identity primary key,
  passenger_id bigint not null references public.passengers(id) on delete cascade,
  was_flight text,
  was_time text,
  new_flight text,
  new_time text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text,
  close_reason text check (close_reason in ('PRINTED', 'SAME_AS_TAG'))
);
create unique index if not exists airvalet_flight_tag_alerts_open_uq
  on public.airvalet_flight_tag_alerts (passenger_id) where closed_at is null;
alter table public.airvalet_flight_tag_alerts enable row level security;
-- no policies: read/write only through the functions below.
revoke all on public.airvalet_flight_tag_alerts from anon, authenticated;

-- "DD 5:15 PM" (HH:MM → 12 h; anything else as typed).
create or replace function public.airvalet_fta_txt(p_flight text, p_time text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(p_flight, '')), ''),
    case when btrim(coalesce(p_time, '')) ~ '^\d{1,2}:\d{2}$' and split_part(btrim(p_time), ':', 1)::int < 24
         then to_char(btrim(p_time)::time, 'FMHH12:MI AM') else nullif(btrim(coalesce(p_time, '')), '') end)), '')
$$;

-- activity_log trigger (per statement): robot flight change → open / update the car's alert.
-- makers-sync writes both fields of one move in ONE insert, after the car was updated, so the passenger row already
-- has the new values: a field that changed takes its old value from its log row, a field without a row is unchanged
-- (current = was). A later move keeps the FIRST was_* (the tag that was printed).
create or replace function public.airvalet_flight_tag_alert_on_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  for m in
    select n.passenger_id,
           (array_agg(n.old_value order by n.id) filter (where n.field_name = 'return_flight'))[1] as old_flight,
           bool_or(n.field_name = 'return_flight') as has_flight,
           (array_agg(n.old_value order by n.id) filter (where n.field_name = 'departure_time'))[1] as old_time,
           bool_or(n.field_name = 'departure_time') as has_time,
           x.return_flight, x.departure_time
      from new_rows n join public.passengers x on x.id = n.passenger_id
     where n.action = 'FLIGHT_NOTE' and n.changed_by = 'Makers robot'
       and n.field_name in ('departure_time', 'return_flight') and x.status in ('PENDING', 'NO DATE')
     group by n.passenger_id, x.return_flight, x.departure_time
  loop
    insert into public.airvalet_flight_tag_alerts (passenger_id, was_flight, was_time, new_flight, new_time)
    values (m.passenger_id,
            case when m.has_flight then m.old_flight else m.return_flight end,
            case when m.has_time then m.old_time else m.departure_time end,
            m.return_flight, m.departure_time)
    on conflict (passenger_id) where closed_at is null
    do update set new_flight = excluded.new_flight, new_time = excluded.new_time, updated_at = now();
    -- Moved back to the tag the car already has: nothing to print.
    update public.airvalet_flight_tag_alerts a set closed_at = now(), closed_by = 'Makers robot', close_reason = 'SAME_AS_TAG'
     where a.passenger_id = m.passenger_id and a.closed_at is null
       and upper(btrim(coalesce(a.was_flight, ''))) = upper(btrim(coalesce(a.new_flight, '')))
       and btrim(coalesce(a.was_time, '')) = btrim(coalesce(a.new_time, ''));
  end loop;
  return null;
end $$;
revoke all on function public.airvalet_flight_tag_alert_on_log() from public, anon, authenticated;

drop trigger if exists trg_activity_log_flight_tag_alert on public.activity_log;
create trigger trg_activity_log_flight_tag_alert after insert on public.activity_log
  referencing new table as new_rows
  for each statement execute function public.airvalet_flight_tag_alert_on_log();

-- Open alerts for the app (cars still waiting only).
create or replace function public.airvalet_flight_tag_alerts_open()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.airvalet_portal_require_ops();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'passenger_id', a.passenger_id, 'ticket', x.ticket, 'name', x.name, 'car', x.car, 'color', x.color,
             'loc', x.loc, 'was', public.airvalet_fta_txt(a.was_flight, a.was_time), 'now', public.airvalet_fta_txt(a.new_flight, a.new_time),
             'changed_at', a.updated_at) order by a.created_at)
      from public.airvalet_flight_tag_alerts a join public.passengers x on x.id = a.passenger_id
     where a.closed_at is null and x.status in ('PENDING', 'NO DATE')), '[]'::jsonb);
end $$;
revoke all on function public.airvalet_flight_tag_alerts_open() from public, anon;
grant execute on function public.airvalet_flight_tag_alerts_open() to authenticated;

-- The app printed this car's flight tag (good answer from the printer, not queued): close its alert.
create or replace function public.airvalet_flight_tag_alert_printed(p_passenger_id bigint)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer; v_who text := nullif(btrim(coalesce(auth.jwt() ->> 'email', '')), ''); v_p record;
begin
  perform public.airvalet_portal_require_ops();
  update public.airvalet_flight_tag_alerts a set closed_at = now(), closed_by = v_who, close_reason = 'PRINTED'
   where a.passenger_id = p_passenger_id and a.closed_at is null;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    select x.name, x.ticket, x.loc into v_p from public.passengers x where x.id = p_passenger_id;
    insert into public.activity_log (ts, action, passenger, ticket, location, detail, passenger_id, changed_by)
    values (to_char(now() at time zone 'America/New_York', 'FMMM/FMDD/YYYY, FMHH12:MI:SS AM'), 'EDITED', v_p.name, coalesce(v_p.ticket, ''),
            coalesce(v_p.loc, ''), 'New flight tag printed (flight changed alert closed)', p_passenger_id, coalesce(v_who, 'app'));
  end if;
  return v_n;
end $$;
revoke all on function public.airvalet_flight_tag_alert_printed(bigint) from public, anon;
grant execute on function public.airvalet_flight_tag_alert_printed(bigint) to authenticated;

-- Repeat push (staff reminders): the function below is the production definition of 2026-11-29 plus the
-- FLIGHT_TAG branch at the end.
CREATE OR REPLACE FUNCTION public.airvalet_staff_reminders(p_now timestamp with time zone)
 RETURNS TABLE(code text, category text, dedupe_key text, passenger_id bigint, ticket text, body text, due_at timestamp with time zone, expires_at timestamp with time zone, grp text, gtext text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with t as (select (p_now at time zone 'America/New_York')::date as d),
c as (select (coalesce(max(f.since), p_now) at time zone 'America/New_York')::date as since_d, max(f.move_lead_min) as mv
        from public.airvalet_staff_reminder_config f),
p as (
  select x.id, x.ticket, x.status, x.loc, x.carwash_status, x.departure_time, x.checkin_date, x.obs,
         public.airvalet_ret_date(x.ret) as rd,
         public.airvalet_wb_eta_min(btrim(coalesce(x.departure_time, ''))) as wb_eta,
         public.airvalet_return_operator_of(x.return_operator, x.not_returning_with_makers_air, x.ticket) as op,
         x.delivery_at_customs, x.delivery_type, x.welcome_back_sent_at,
         upper(regexp_replace(btrim(coalesce(x.loc, '')), '\s+', ' ', 'g')) as locn,
         coalesce(x.obs, '') ~* '(APPROX|ESTIMATED RETURN DATE)' as approx,
         (x.checkin_date is not null and public.airvalet_ret_date(x.ret) = (x.checkin_date at time zone 'America/New_York')::date) as day_trip
    from public.passengers x where x.status in ('PENDING', 'NO DATE')
),
a as (
  select p.*, case when p.op = 'MAKERS' then case when p.delivery_at_customs then 'CUSTOMS' else 'HANGAR 19' end
                   when p.op = 'ASCEND' then 'CUSTOMS' end as target
    from p
),
cw as (select a.* from a, t where a.carwash_status = 'CARWASH'),
fu as (select a.* from a, t where a.status = 'NO DATE' or a.approx or (a.status = 'PENDING' and (a.rd is null or a.rd < t.d))),
nd as (select a.* from a where a.status = 'NO DATE' or a.rd is null),
del as (  -- Customs deliveries (isCustomsCommEligible): status DELIVERED, type CUSTOMS, after the feature start
  select x.id, x.ticket, x.checkout_date, public.airvalet_ret_date(x.ret) as rd,
         public.airvalet_customs_eta_min(x.departure_time) as c_eta,
         x.customs_welcome_sent, x.customs_gratuity_sent, x.customs_gratuity_dismissed
    from public.passengers x
   where x.status = 'DELIVERED' and x.delivery_type = 'CUSTOMS'
     and x.checkout_date >= timestamptz '2026-07-12 09:50:00-04' and x.checkout_date > p_now - interval '3 days'
)
-- Car wash, 3 / 1 days before
select 'CW_D' || (cw.rd - t.d), case when cw.rd - t.d = 3 then 'CARWASH_ADMIN' else 'CARWASH' end, 'REM:CW_D' || (cw.rd - t.d) || ':' || cw.id || ':' || cw.rd, cw.id, cw.ticket,
       'Car wash in ' || (cw.rd - t.d) || case when cw.rd - t.d = 1 then ' day: ' else ' days: ' end || coalesce(cw.ticket, '?') || ' (' || to_char(cw.rd, 'Dy Mon FMDD') || ')',
       public.airvalet_ny_at(t.d, 540), public.airvalet_ny_at(t.d, 1320),
       'CW_D' || (cw.rd - t.d) || ':' || cw.rd,
       'Car wash in ' || (cw.rd - t.d) || case when cw.rd - t.d = 1 then ' day' else ' days' end || ' (' || to_char(cw.rd, 'Dy Mon FMDD') || '): {t}'
  from cw, t where cw.rd - t.d in (3, 1)
union all
-- Car wash, return day: 08:00, 10:00 … 20:00 until done
select 'CW_DAY', 'CARWASH', 'REM:CW_DAY:' || cw.id || ':' || cw.rd || ':' || s.m, cw.id, cw.ticket,
       'Car wash today: ' || coalesce(cw.ticket, '?') || ' — not marked washed yet',
       public.airvalet_ny_at(t.d, s.m), public.airvalet_ny_at(t.d, s.m + 120),
       'CW_DAY:' || cw.rd || ':' || s.m, 'Car wash today, not marked washed yet: {t}'
  from cw, t, generate_series(480, 1200, 120) s(m) where cw.rd = t.d
union all
-- Car wash pending, return far away or not set: every 3 days
select 'CW_E3', 'CARWASH', 'REM:CW_E3:' || cw.id || ':' || t.d, cw.id, cw.ticket,
       'Car wash pending: ' || coalesce(cw.ticket, '?') || ' (return ' || coalesce(to_char(cw.rd, 'Dy Mon FMDD'), 'not set') || ')',
       public.airvalet_ny_at(t.d, 540), public.airvalet_ny_at(t.d, 1320),
       'CW_E3:' || t.d, 'Car wash pending: {t}'
  from cw, t, c where (cw.rd is null or cw.rd > t.d + 3) and (t.d - c.since_d) % 3 = 0
union all
-- Return follow-up list: one summary every 3 days
select 'FOLLOWUP_E3', 'FOLLOWUP', 'REM:FOLLOWUP_E3:' || t.d, null, null,
       count(*) || case when count(*) = 1 then ' car' else ' cars' end || ' to check (return follow-up): ' || string_agg(coalesce(fu.ticket, '?'), ', ' order by fu.rd nulls first, fu.id),
       public.airvalet_ny_at(t.d, 540), public.airvalet_ny_at(t.d, 1320), null, null
  from fu, t, c where (t.d - c.since_d) % 3 = 0 group by t.d having count(*) > 0
union all
-- No usable return date: one summary every day (ADMIN phones)
select 'NODATE_ADMIN', 'NODATE_ADMIN', 'REM:NODATE_ADMIN:' || t.d, null, null,
       count(*) || case when count(*) = 1 then ' car' else ' cars' end || ' without a return date: ' || string_agg(coalesce(nd.ticket, '?'), ', ' order by nd.id),
       public.airvalet_ny_at(t.d, 540), public.airvalet_ny_at(t.d, 1320), null, null
  from nd, t group by t.d having count(*) > 0
union all
-- Customs gratuity link (after the Customs Welcome Back): ETA + 10 min, that day
select 'GRATUITY', 'CUSTOMS', 'REM:GRATUITY:' || del.id || ':' || del.rd || ':' || del.c_eta, del.id, del.ticket,
       'Send gratuity link: ' || coalesce(del.ticket, '?') || ' (at Customs)',
       public.airvalet_ny_at(del.rd, del.c_eta + 10), public.airvalet_ny_at(del.rd, 1439),
       'GRATUITY:' || del.rd || ':' || del.c_eta, 'Send gratuity link (at Customs): {t}'
  from del where del.customs_welcome_sent is true and del.customs_gratuity_sent is not true and del.customs_gratuity_dismissed is not true
             and del.c_eta is not null and del.rd is not null
union all
-- Customs Welcome Back not sent: delivery + 5 min, for 6 h
select 'CUSTOMS_WB', 'CUSTOMS', 'REM:CUSTOMS_WB:' || del.id || ':' || extract(epoch from del.checkout_date)::bigint, del.id, del.ticket,
       'Send Customs Welcome Back: ' || coalesce(del.ticket, '?'),
       del.checkout_date + interval '5 minutes', del.checkout_date + interval '6 hours',
       'CUSTOMS_WB', 'Send Customs Welcome Back: {t}'
  from del where del.customs_welcome_sent is not true
union all
-- Hangar 19 Welcome Back: ETA − 30 min, until ETA + 2 h
select 'H19_WB', 'WELCOME_BACK', 'REM:H19_WB:' || a.id || ':' || a.rd || ':' || a.wb_eta || case when o.m = 30 then '' else ':' || o.m end, a.id, a.ticket,
       'Send Welcome Back: ' || coalesce(a.ticket, '?') || ' lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM') || ' (in ' || o.m || ' min)',
       public.airvalet_ny_at(a.rd, a.wb_eta - o.m),
       public.airvalet_ny_at(a.rd, case when o.m = 10 then a.wb_eta else a.wb_eta - o.m + 9 end),
       'H19_WB:' || a.rd || ':' || a.wb_eta || ':' || o.m,
       'Send Welcome Back, lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM') || ' (in ' || o.m || ' min): {t}'
  from a, t, (values (30), (20), (10)) o(m) where a.op = 'MAKERS' and coalesce(a.delivery_type, '') <> 'CUSTOMS' and a.welcome_back_sent_at is null
              and a.rd = t.d and a.wb_eta is not null and not a.day_trip
union all
-- Day trip Welcome Back (owner 2026-11-06): ETA − 60 min, until ETA + 2 h, any return operator
select 'DAYTRIP_WB', 'WELCOME_BACK', 'REM:DAYTRIP_WB:' || a.id || ':' || a.rd || ':' || a.wb_eta || case when o.m = 60 then '' else ':' || o.m end, a.id, a.ticket,
       'Day trip lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM') || ' (in ' || o.m || ' min) — send Welcome Back: ' || coalesce(a.ticket, '?'),
       public.airvalet_ny_at(a.rd, a.wb_eta - o.m),
       public.airvalet_ny_at(a.rd, case when o.m = 10 then a.wb_eta else a.wb_eta - o.m + 9 end),
       'DAYTRIP_WB:' || a.rd || ':' || a.wb_eta || ':' || o.m,
       'Day trip lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM') || ' (in ' || o.m || ' min), send Welcome Back: {t}'
  from a, t, (values (60), (20), (10)) o(m) where a.day_trip and a.welcome_back_sent_at is null and a.rd = t.d and a.wb_eta is not null
union all
-- Car not at its pickup place, return today: ETA − move_lead_min (only when set), until ETA + 1 h
select 'MOVE', 'POSITION', 'REM:MOVE:' || a.id || ':' || a.rd || ':' || a.wb_eta || ':' || replace(a.target, ' ', '_') || ':' || c.mv, a.id, a.ticket,
       case when a.target = 'CUSTOMS' then 'Take ' || coalesce(a.ticket, '?') || ' to Customs' else 'Move ' || coalesce(a.ticket, '?') || ' to Hangar 19' end
         || ' — lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM'),
       public.airvalet_ny_at(a.rd, a.wb_eta - c.mv), public.airvalet_ny_at(a.rd, a.wb_eta + 60),
       'MOVE:' || a.rd || ':' || a.wb_eta || ':' || replace(a.target, ' ', '_'),
       case when a.target = 'CUSTOMS' then 'Take to Customs' else 'Move to Hangar 19' end
         || ', lands ' || to_char(make_time(a.wb_eta / 60, a.wb_eta % 60, 0), 'FMHH12:MI AM') || ': {t}'
  from a, t, c where c.mv is not null and a.rd = t.d and a.target is not null and a.locn <> a.target and a.wb_eta is not null
union all
-- Check-in without a hangar: + 30 min, within 24 h of the check-in
select 'NO_HANGAR', 'POSITION', 'REM:NO_HANGAR:' || a.id, a.id, a.ticket,
       coalesce(a.ticket, '?') || ' has no hangar — set where the car is',
       a.checkin_date + interval '30 minutes', a.checkin_date + interval '24 hours',
       'NO_HANGAR', 'No hangar set (set where the car is): {t}'
  from a where a.locn = '' and a.checkin_date is not null
union all
-- Returns tomorrow without a time: one summary at 18:00
select 'TMRW_NO_TIME', 'DAILY', 'REM:TMRW_NO_TIME:' || t.d, null, null,
       count(*) || case when count(*) = 1 then ' car leaves' else ' cars leave' end || ' tomorrow without a time: ' || string_agg(coalesce(a.ticket, '?'), ', ' order by a.id),
       public.airvalet_ny_at(t.d, 1080), public.airvalet_ny_at(t.d, 1320), null, null
  from a, t where a.rd = t.d + 1 and a.wb_eta is null group by t.d having count(*) > 0
union all
-- Return date passed, not delivered: one summary at 08:00
select 'OVERDUE', 'DAILY', 'REM:OVERDUE:' || t.d, null, null,
       count(*) || case when count(*) = 1 then ' car is' else ' cars are' end || ' past the return date: ' || string_agg(coalesce(a.ticket, '?'), ', ' order by a.rd, a.id),
       public.airvalet_ny_at(t.d, 480), public.airvalet_ny_at(t.d, 1320), null, null
  from a, t where a.status = 'PENDING' and a.rd < t.d group by t.d having count(*) > 0
union all
-- Flight changed by the Makers robot, new flight tag not printed yet (owner 2026-11-29): every 15 min, 6:00 AM–5:30 PM,
-- until the app prints it (airvalet_flight_tag_alerts). Same group key per alert → the newer push replaces the older card.
select 'FLIGHT_TAG', 'DAILY', 'REM:FLIGHT_TAG:' || fa.id || ':' || t.d || ':' || s.m, fa.passenger_id, x.ticket,
       'Flight changed, print new tag ' || coalesce(x.ticket, '?') || ': ' || coalesce(x.name, '') || ' · '
         || coalesce(public.airvalet_fta_txt(fa.was_flight, fa.was_time), '-') || ' → ' || coalesce(public.airvalet_fta_txt(fa.new_flight, fa.new_time), '-'),
       public.airvalet_ny_at(t.d, s.m), public.airvalet_ny_at(t.d, s.m + 15),
       'FLIGHT_TAG-' || fa.id, 'Flight changed, print new tag: {t}'
  from public.airvalet_flight_tag_alerts fa join public.passengers x on x.id = fa.passenger_id, t, generate_series(360, 1050, 15) s(m)
 where fa.closed_at is null and x.status in ('PENDING', 'NO DATE')
   and public.airvalet_ny_at(t.d, s.m) >= fa.updated_at + interval '10 minutes';
$function$;

-- Backfill (owner 2026-11-29): robot changes since Sat 11/28 6:30 PM whose new tag was never printed
-- (CHARL JORDAAN 1127-1 DD 5:15 PM → JR 9:00 AM).
insert into public.airvalet_flight_tag_alerts (passenger_id, was_flight, was_time, new_flight, new_time, created_at, updated_at)
select x.id,
       coalesce((select l.old_value from public.activity_log l where l.passenger_id = x.id and l.changed_by = 'Makers robot' and l.action = 'FLIGHT_NOTE'
                  and l.field_name = 'return_flight' and l.created_at >= timestamptz '2026-11-28 18:30-05' order by l.created_at, l.id limit 1), x.return_flight),
       coalesce((select l.old_value from public.activity_log l where l.passenger_id = x.id and l.changed_by = 'Makers robot' and l.action = 'FLIGHT_NOTE'
                  and l.field_name = 'departure_time' and l.created_at >= timestamptz '2026-11-28 18:30-05' order by l.created_at, l.id limit 1), x.departure_time),
       x.return_flight, x.departure_time,
       (select max(l.created_at) from public.activity_log l where l.passenger_id = x.id and l.changed_by = 'Makers robot' and l.action = 'FLIGHT_NOTE'
         and l.created_at >= timestamptz '2026-11-28 18:30-05'),
       (select max(l.created_at) from public.activity_log l where l.passenger_id = x.id and l.changed_by = 'Makers robot' and l.action = 'FLIGHT_NOTE'
         and l.created_at >= timestamptz '2026-11-28 18:30-05')
  from public.passengers x
 where x.status in ('PENDING', 'NO DATE')
   and exists (select 1 from public.activity_log l where l.passenger_id = x.id and l.changed_by = 'Makers robot' and l.action = 'FLIGHT_NOTE'
                and l.created_at >= timestamptz '2026-11-28 18:30-05')
on conflict (passenger_id) where closed_at is null do nothing;
