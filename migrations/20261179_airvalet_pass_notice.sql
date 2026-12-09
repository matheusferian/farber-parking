-- 20261179 — Valet Pass: per-guest notice box (owner 2026-12-09).
-- A simple box at the top of one guest's Pass: a title, a short text and an
-- optional video link (public bucket guest-media). First use: after-hours
-- pickup by lockbox for a guest returning with another operator. Reusable
-- for other lockbox cases. Nothing shows for any other guest.
--
-- Changes: new table airvalet_pass_notices (service_role only) and one new
-- key, pass.notice, in airvalet_portal_view (body otherwise identical to the
-- live definition of 2026-12-09). No guest data in this file: rows are
-- inserted separately.
-- Rollback: 20261179_airvalet_pass_notice_rollback.sql

begin;

create table if not exists public.airvalet_pass_notices (
  passenger_id bigint primary key references public.passengers(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 60),
  body         text not null check (char_length(body) between 1 and 400),
  video_url    text check (video_url is null or video_url ~ '^https://sfewtirvqhrpanwhbchd\.supabase\.co/storage/v1/object/public/guest-media/[A-Za-z0-9_-]{6,64}\.mp4$'),
  video_label  text check (video_label is null or char_length(video_label) between 1 and 80),
  active       boolean not null default true,
  show_until   timestamptz,
  created_at   timestamptz not null default now(),
  created_by   text
);
alter table public.airvalet_pass_notices enable row level security;
revoke all on table public.airvalet_pass_notices from public, anon, authenticated;
grant select, insert, update, delete on table public.airvalet_pass_notices to service_role;

CREATE OR REPLACE FUNCTION public.airvalet_portal_view(p_token text, p_client text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r        record;
  v_p      public.passengers%rowtype;
  v_st     public.airvalet_pass_state%rowtype;
  v_set    public.airvalet_portal_settings%rowtype;
  v_req    public.airvalet_pass_requests%rowtype;
  v_wash   public.airvalet_pass_requests%rowtype;
  v_pickup text;
  v_status text;
  v_ret_at timestamptz;
  v_today  date := (now() at time zone 'America/New_York')::date;
  v_wash_state text;
  v_vehicle text;
  v_ref    text;
  v_day_trip boolean;
  v_hangar text;
  v_others jsonb;
  v_notice jsonb;  -- per-guest notice box (owner 2026-12-09)
begin
  select * into r from public.airvalet_portal_resolve(p_token, p_client);
  if r.o_state <> 'ok' then return jsonb_build_object('state', r.o_state); end if;

  select * into v_p   from public.passengers p where p.id = r.o_passenger_id;
  select * into v_st  from public.airvalet_pass_state s where s.passenger_id = v_p.id;
  select * into v_set from public.airvalet_portal_settings;
  select * into v_req from public.airvalet_pass_requests q
   where q.passenger_id = v_p.id and q.kind = 'RETURN_CHANGE' and q.status = 'PENDING';
  select * into v_wash from public.airvalet_pass_requests q
   where q.passenger_id = v_p.id and q.kind = 'CAR_WASH' and q.status = 'PENDING';

  update public.airvalet_pass_links l
     set first_opened_at = coalesce(l.first_opened_at, now()), last_opened_at = now(), open_count = l.open_count + 1
   where l.id = r.o_link_id;

  -- P3: Customs only when the team confirmed it. MAKERS + approved exception
  -- (delivery_at_customs) is a staff decision already; ASCEND needs the
  -- explicit confirmation. Until then: no pickup place is promised.
  v_pickup := case
    when v_p.return_operator = 'MAKERS' and coalesce(v_p.delivery_at_customs, false) then 'CUSTOMS_EXCEPTION'
    when v_p.return_operator = 'MAKERS' then 'HANGAR_19'
    when v_p.return_operator = 'ASCEND' and v_st.customs_confirmed_at is not null then 'CUSTOMS_ASCEND'
    when v_p.return_operator = 'ASCEND' then 'TO_BE_CONFIRMED'
    else 'OTHER' end;
  v_status := case
    -- car waiting at Customs until the gratuity link goes out (owner 2026-10-25)
    -- audit 2026-11-06 (A4): also ends when staff dismiss the gratuity reminder, or 12 h after the Customs delivery
    when v_p.status = 'DELIVERED' and v_p.delivery_type = 'CUSTOMS' and coalesce(v_p.customs_gratuity_sent, false) = false
         and coalesce(v_p.customs_gratuity_dismissed, false) = false
         and (v_p.checkout_date is null or v_p.checkout_date > now() - interval '12 hours') then 'CUSTOMS_CONFIRMED'
    when v_p.status = 'DELIVERED' then 'DELIVERED'
    when v_pickup in ('CUSTOMS_EXCEPTION', 'CUSTOMS_ASCEND') and v_st.ready_at is not null then 'CUSTOMS_CONFIRMED'
    when v_st.ready_at is not null then 'READY'
    -- HANGAR 19 on the return day (owner 2026-10-25)
    when v_pickup = 'HANGAR_19' and upper(btrim(coalesce(v_p.loc, ''))) = 'HANGAR 19'
         and (public.airvalet_return_at(v_p.ret, null) at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date then 'READY'
    else 'PARKED' end;

  v_ret_at := public.airvalet_return_at(v_p.ret, v_p.ret_time);
  -- Day trip (owner 2026-11-06): back the same day the car was checked in. The pass
  -- tells the guest which hangar to come back to (only a real 'HANGAR <n>' location).
  v_day_trip := v_p.status not in ('DELIVERED', 'ARCHIVED') and v_p.created_at is not null
    and (public.airvalet_return_at(v_p.ret, null) at time zone 'America/New_York')::date
        = (v_p.created_at at time zone 'America/New_York')::date;
  v_hangar := case when upper(btrim(coalesce(v_p.loc, ''))) ~ '^HANGAR +[0-9]+$'
    then 'Hangar ' || substring(upper(btrim(v_p.loc)) from '[0-9]+$') end;
  v_wash_state := case
    when v_p.status not in ('PENDING', 'NO DATE') or v_st.ready_at is not null then 'NONE'
    when v_wash.id is not null then 'REQUESTED'
    when v_p.carwash_status = 'CARWASH' then 'SCHEDULED'
    when v_p.carwash_status = 'SEND_PRICE' then 'PRICE_PENDING'
    when v_p.carwash_status = 'WASHED' then 'DONE'
    when v_ret_at is not null and v_ret_at - now() >= make_interval(hours => v_set.car_wash_lead_hours) then 'REQUEST'
    else 'CONTACT' end;
  v_vehicle := nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(v_p.color, '')), ''), nullif(btrim(coalesce(v_p.car, '')), ''))), '');
  -- Stage 1 (flag gratuity_reference, OFF by default): Stripe ties the tip to the car.
  -- Owner 2026-11-21 (Bonutti: father + daughter, 2 cars, one phone): the pass also lists the
  -- other cars we hold for the SAME phone (last 10 digits), still with us. Read-only facts only —
  -- never their link, key place or internal ids.
  select coalesce(jsonb_agg(x.o order by x.id), '[]'::jsonb) into v_others from (
    select o.id, jsonb_build_object(
      'ticket', nullif(btrim(coalesce(o.ticket, '')), ''),
      'vehicle', nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(o.color, '')), ''), nullif(btrim(coalesce(o.car, '')), ''))), ''),
      'return_date', nullif(btrim(coalesce(o.ret, '')), ''),
      'return_flight', nullif(upper(btrim(coalesce(o.return_flight, ''))), ''),
      'arrival_time', case when btrim(coalesce(o.departure_time, '')) ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then btrim(o.departure_time) end,
      'pickup', case
        when o.return_operator = 'MAKERS' and coalesce(o.delivery_at_customs, false) then 'CUSTOMS_EXCEPTION'
        when o.return_operator = 'MAKERS' then 'HANGAR_19'
        when o.return_operator = 'ASCEND' and os.customs_confirmed_at is not null then 'CUSTOMS_ASCEND'
        when o.return_operator = 'ASCEND' then 'TO_BE_CONFIRMED'
        else 'OTHER' end) as o
      from public.passengers o
      left join public.airvalet_pass_state os on os.passenger_id = o.id
     where o.id <> v_p.id and o.status in ('PENDING', 'NO DATE')
       and length(regexp_replace(coalesce(v_p.phone, ''), '[^0-9]', '', 'g')) >= 10
       and right(regexp_replace(coalesce(o.phone, ''), '[^0-9]', '', 'g'), 10) = right(regexp_replace(coalesce(v_p.phone, ''), '[^0-9]', '', 'g'), 10)
     order by o.id limit 6) x;
  v_ref := case when v_set.gratuity_reference then '?client_reference_id=pax-' || v_p.id else '' end;

  -- Per-guest notice (owner 2026-12-09: after-hours pickup box). Only this guest's own
  -- active row, until show_until, never after delivery. Text + optional video link.
  select jsonb_strip_nulls(jsonb_build_object('title', n.title, 'body', n.body,
           'video_url', n.video_url, 'video_label', n.video_label))
    into v_notice
    from public.airvalet_pass_notices n
   where n.passenger_id = v_p.id and n.active
     and (n.show_until is null or now() < n.show_until)
     and coalesce(v_p.status, '') not in ('DELIVERED', 'ARCHIVED');

  return jsonb_build_object(
    'state', 'ok',
    'pass', jsonb_build_object(
      -- the guest's own ticket number, shown small on the pass for reference (owner 2026-10-26)
      'ticket', nullif(btrim(coalesce(v_p.ticket, '')), ''),
      'notice', v_notice,
      'other_cars', v_others,
      'vehicle', v_vehicle,
      'status', v_status,
      'pickup', v_pickup,
      'has_photo', (v_p.status not in ('DELIVERED', 'ARCHIVED') or v_status = 'CUSTOMS_CONFIRMED') and exists (select 1 from public.airvalet_pass_photos ph where ph.passenger_id = v_p.id),
      'day_trip', coalesce(v_day_trip, false),
      'day_trip_hangar', case when v_day_trip then coalesce(v_hangar, 'Hangar 19') end,  -- owner 2026-11-06: day trips are always Hangar 19
      'key_with_guest', coalesce(v_day_trip, false) and coalesce(v_p.key_with_guest, false),
      'return_date', nullif(btrim(coalesce(v_p.ret, '')), ''),
      'return_time', to_char(v_p.ret_time, 'HH24:MI'),
      'return_flight', nullif(upper(btrim(coalesce(v_p.return_flight, ''))), ''),
      'arrival_time', case when btrim(coalesce(v_p.departure_time, '')) ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then btrim(v_p.departure_time) end,
      'pending_return', case when v_req.id is null then null else jsonb_build_object(
          'reason', v_req.reason, 'date', v_req.requested_date, 'time', to_char(v_req.requested_time, 'HH24:MI'),
          'carrier', v_req.carrier, 'created_at', v_req.created_at) end,
      'car_wash', v_wash_state,
      'ready_by_staff', v_st.ready_at is not null,
      'car_wash_lead_hours', v_set.car_wash_lead_hours,
      'lockbox', case when v_st.lockbox_authorized_at is null  -- audit 1105: lockbox
                       or v_p.status in ('DELIVERED', 'ARCHIVED') or v_status in ('DELIVERED', 'CUSTOMS_CONFIRMED')
                       or nullif(btrim(coalesce(v_p.pickup_auth_name, '')), '') is not null
                       or (public.airvalet_return_at(v_p.ret, null) is not null
                           and (public.airvalet_return_at(v_p.ret, null) at time zone 'America/New_York')::date < v_today)
                     then null else jsonb_build_object(
          'authorized', true,
          'reveal_on', v_st.lockbox_reveal_on,
          'code', case when v_st.lockbox_reveal_on is not null and v_today >= v_st.lockbox_reveal_on then v_st.lockbox_code end) end,
      'requests_enabled', v_set.requests_enabled and v_p.status in ('PENDING', 'NO DATE'),
      'chat_enabled', v_set.chat_enabled and v_p.status <> 'ARCHIVED',
      'valet_hours', v_set.valet_hours,
      'contacts', jsonb_strip_nulls(jsonb_build_object(
          'valet_phone', v_set.valet_phone, 'text_phone', v_set.text_phone, 'reservations_phone', v_set.reservations_phone)),
      'gratuity_url', case when v_set.gratuity_url is not null then v_set.gratuity_url || v_ref end,
      -- Dynamic checkout amounts (flag, OFF by default). Dollars for display; the
      -- server re-checks every amount against min/max before calling Stripe.
      'gratuity_checkout', case when v_set.gratuity_checkout_enabled or v_p.id = any (v_set.gratuity_checkout_passenger_ids) then jsonb_build_object(
          'amounts', (select jsonb_agg(a / 100.0 order by o) from unnest(v_set.gratuity_amounts_cents) with ordinality u(a, o)),
          'min', v_set.gratuity_min_cents / 100.0, 'max', v_set.gratuity_max_cents / 100.0) end,
      'terms_published', v_set.terms_published,
      -- Smart Tips (owner 2026-10-27): a tip received in person, or a Stripe gratuity
      -- Stripe confirmed (succeeded, not refunded) → the pass thanks the guest
      -- instead of asking again. Yes/no only, never the amount.
      'tip_thanks', v_p.status = 'DELIVERED' and ((coalesce(v_p.tip_received, false) and coalesce(v_p.tip_in_person_cents, 500) >= 500)   -- owner 2026-10-27: cash under $5 is not a tip for the passenger (the link stays); it still counts in the Closing
        or exists (select 1 from public.payments pay where pay.passenger_id = v_p.id
                     and pay.type = 'TIP' and pay.status = 'succeeded' and pay.amount_cents > 0))
    ));
end $function$;

commit;
