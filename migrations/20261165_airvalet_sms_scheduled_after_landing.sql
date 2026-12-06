-- Owner 2026-12-06 (Scott Hiaasen, Ascend at Customs): "send the valet pass with the tip option when the car is
-- delivered, 15 min after the plane lands". A scheduled row can now:
--   • wait for a landing: after_leg = the Spidertracks leg key ('flight|tail|HH:MM'), after_minutes after LANDED
--     (send_at stays as the latest time it may go if no LANDED is seen);
--   • be the normal delivered text (message_type VEHICLE_DELIVERED: pass link + Gratuity), body from the template;
--   • deliver the car at Customs first (deliver_at_customs) when staff have not delivered it yet — same fields the
--     app writes for a Customs delivery, plus the car's history. A car staff already delivered is left alone, and
--     the delivered text keeps its usual one-per-car key (never twice).

alter table public.airvalet_sms_scheduled
  add column if not exists message_type text not null default 'REPLY',
  add column if not exists after_leg text,
  add column if not exists after_minutes int,
  add column if not exists deliver_at_customs boolean not null default false;
alter table public.airvalet_sms_scheduled alter column body drop not null;
alter table public.airvalet_sms_scheduled drop constraint if exists airvalet_sms_scheduled_body_check;
alter table public.airvalet_sms_scheduled drop constraint if exists airvalet_sms_scheduled_kind_check;
alter table public.airvalet_sms_scheduled add constraint airvalet_sms_scheduled_kind_check check (
  (message_type = 'REPLY' and body is not null and char_length(body) between 16 and 480 and body like 'Farber Parking:%')
  or (message_type = 'VEHICLE_DELIVERED' and body is null));
alter table public.airvalet_sms_scheduled drop constraint if exists airvalet_sms_scheduled_after_check;
alter table public.airvalet_sms_scheduled add constraint airvalet_sms_scheduled_after_check check (
  (after_leg is null and after_minutes is null) or (after_leg is not null and after_minutes between 0 and 180));

drop function if exists public.airvalet_sms_scheduled_claim();
create function public.airvalet_sms_scheduled_claim()
returns table (id bigint, passenger_id bigint, body text, device_key_hash text, created_by uuid, created_by_name text,
               message_type text, deliver_at_customs boolean)
language plpgsql security definer set search_path to '' as $$
begin
  update public.airvalet_sms_scheduled s set status = 'skipped', done_at = now(), result = jsonb_build_object('code', 'TOO_LATE')
   where s.status = 'queued' and s.send_at < now() - interval '2 hours';
  return query
  with due as (
    select s.id from public.airvalet_sms_scheduled s
     where s.status = 'queued'
       and (s.send_at <= now()
         or (s.after_leg is not null and exists (
               select 1 from public.airvalet_spider_events e
                where e.leg_key = s.after_leg and e.event = 'LANDED'
                  and e.at + make_interval(mins => s.after_minutes) <= now())))
     order by s.send_at
     for update skip locked
     limit 20)
  update public.airvalet_sms_scheduled s
     set status = 'sending', attempts = s.attempts + 1
    from due, public.airvalet_sms_devices d
   where s.id = due.id and d.id = s.device_id
  returning s.id, s.passenger_id, s.body, encode(d.key_hash, 'hex'), s.created_by, s.created_by_name, s.message_type, s.deliver_at_customs;
end $$;
revoke all on function public.airvalet_sms_scheduled_claim() from public, anon, authenticated;
grant execute on function public.airvalet_sms_scheduled_claim() to service_role;

-- Customs delivery for a scheduled row (only while the car is still here). Returns true if it delivered now.
create or replace function public.airvalet_sms_scheduled_deliver(p_id bigint)
returns boolean language plpgsql security definer set search_path to '' as $$
declare v public.passengers%rowtype; v_by text;
begin
  select p.* into v from public.passengers p join public.airvalet_sms_scheduled s on s.passenger_id = p.id
   where s.id = p_id and s.deliver_at_customs for update of p;
  if not found or upper(coalesce(v.status, '')) in ('DELIVERED', 'ARCHIVED') then return false; end if;
  select 'Scheduled (' || coalesce(s.created_by_name, 'owner') || ')' into v_by from public.airvalet_sms_scheduled s where s.id = p_id;
  update public.passengers set status = 'DELIVERED',
         deldate = to_char(now() at time zone 'America/New_York', 'FMMM/FMDD/YYYY'),
         checkout_date = now(), delivery_type = 'CUSTOMS', loc = 'CUSTOMS', previous_delivery_location = v.loc
   where id = v.id and status <> 'DELIVERED';
  insert into public.activity_log (ts, action, passenger, ticket, location, detail, passenger_id, changed_by)
  values (to_char(now() at time zone 'America/New_York', 'FMMM/FMDD/YYYY, FMHH12:MI:SS AM'), 'DELIVERED_FROM_LOCATION', v.name, v.ticket, 'CUSTOMS',
          'Delivered at Customs (Ascend hands the key), ' || (select after_minutes from public.airvalet_sms_scheduled where id = p_id) ||
          ' min after landing — scheduled with the delivered text. Previous location: ' || coalesce(v.loc, ''), v.id, v_by);
  insert into public.vehicle_location_history (passenger_id, ticket, passenger_name, from_location, to_location, action, note, created_by)
  values (v.id, v.ticket, v.name, v.loc, 'CUSTOMS', 'DELIVERED (CUSTOMS)', 'Scheduled delivery after landing', v_by);
  return true;
end $$;
revoke all on function public.airvalet_sms_scheduled_deliver(bigint) from public, anon, authenticated;
grant execute on function public.airvalet_sms_scheduled_deliver(bigint) to service_role;
