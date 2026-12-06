-- Owner 2026-12-06 (Peter Bonutti: "send him a text 30 min before his takeoff saying his car is at Customs"):
-- a guest text the owner approved, sent by the SERVER at a set time (never the Mac — see 11/19 Leslie).
-- The staff-alert REMINDERS tick (pg_cron, every minute) claims due rows and sends each one through the normal
-- AirValet SMS path (sendAirValetSms, type REPLY): consent, opt-out, approved device, rate limits, inbox, status
-- callback — exactly as if staff had typed it on that device at that minute.
-- Service role only: no policy for anon/authenticated; rows are written by the owner's tools (Management API).

create table if not exists public.airvalet_sms_scheduled (
  id              bigserial primary key,
  passenger_id    bigint not null references public.passengers(id),
  body            text   not null check (char_length(body) between 16 and 480 and body like 'Farber Parking:%'),
  send_at         timestamptz not null,
  device_id       uuid   not null references public.airvalet_sms_devices(id),
  created_by      uuid   not null,
  created_by_name text,
  note            text,
  status          text   not null default 'queued' check (status in ('queued','sending','sent','failed','skipped','cancelled')),
  attempts        int    not null default 0,
  result          jsonb,
  created_at      timestamptz not null default now(),
  done_at         timestamptz
);
create index if not exists airvalet_sms_scheduled_due on public.airvalet_sms_scheduled (send_at) where status = 'queued';

alter table public.airvalet_sms_scheduled enable row level security;
revoke all on public.airvalet_sms_scheduled from anon, authenticated;
revoke all on sequence public.airvalet_sms_scheduled_id_seq from anon, authenticated;

-- Claims due rows once (queued → sending). More than 2 h late = skipped (a "30 min before takeoff" text is
-- wrong after landing). Returns the device key hash (hex) so the send goes through the normal device check.
create or replace function public.airvalet_sms_scheduled_claim()
returns table (id bigint, passenger_id bigint, body text, device_key_hash text, created_by uuid, created_by_name text)
language plpgsql security definer set search_path to '' as $$
begin
  update public.airvalet_sms_scheduled s set status = 'skipped', done_at = now(), result = jsonb_build_object('code', 'TOO_LATE')
   where s.status = 'queued' and s.send_at < now() - interval '2 hours';
  return query
  with due as (
    select s.id from public.airvalet_sms_scheduled s
     where s.status = 'queued' and s.send_at <= now()
     order by s.send_at
     for update skip locked
     limit 20)
  update public.airvalet_sms_scheduled s
     set status = 'sending', attempts = s.attempts + 1
    from due, public.airvalet_sms_devices d
   where s.id = due.id and d.id = s.device_id
  returning s.id, s.passenger_id, s.body, encode(d.key_hash, 'hex'), s.created_by, s.created_by_name;
end $$;
revoke all on function public.airvalet_sms_scheduled_claim() from public, anon, authenticated;
grant execute on function public.airvalet_sms_scheduled_claim() to service_role;
grant select, update on public.airvalet_sms_scheduled to service_role;
