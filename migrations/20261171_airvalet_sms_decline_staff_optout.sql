-- AirValet v2-B (legal review JU01 + JU03). NOT APPLIED. Waits for the owner.
-- Until it is applied the app keeps working: it blocks texting from the ticket history (activity_log
-- field sms_consent = 'declined' / 'opted_out') and these two calls just fail quietly.
--
-- 1) airvalet_sms_record_decline(passenger_id): the passenger said "No texts" at check-in (JU01).
--    Saves a 'revoked' consent row (method checkin_declined) so the server has proof too.
--    Family rule (BRIEF rule 10 context: one phone can belong to the wife while the car is the husband's):
--    if the same phone already agreed to texts on ANOTHER car still with us, nothing is revoked
--    (result OTHER_TICKET_CONSENTED) and only this ticket stays blocked in the app.
-- 2) airvalet_sms_staff_opt_out(passenger_id): the passenger asked to stop in plain words ("please stop
--    texting me"); the team tapped "Mark opted out" (JU03, FCC 47 CFR 64.1200(a)(10), any reasonable means).
--    Same effect as the STOP keyword: phone in airvalet_sms_opt_outs + 'revoked' consent (method staff_manual).
--    The server then blocks every text to that phone (automatic ones included) until the passenger texts START.
--    No confirmation text is sent (that SMS needs the owner's OK, HISTORICO 16.2 JU03).
-- Both: ops roles only (airvalet_sms_require_ops), SECURITY DEFINER, recorded_by = auth.uid().
-- Rollback: 20261171_airvalet_sms_decline_staff_optout_rollback.sql
begin;
set local lock_timeout = '5s';

alter table public.airvalet_sms_consents drop constraint if exists airvalet_sms_consents_method_check;
alter table public.airvalet_sms_consents add constraint airvalet_sms_consents_method_check
  check (method in ('checkin_attendant', 'keyword_start', 'keyword_stop', 'twilio_21610', 'checkin_declined', 'staff_manual'));

create or replace function public.airvalet_sms_record_decline(p_passenger_id bigint)
returns table(result text, phone_e164 text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_phone text;
  v_pax   public.passengers%rowtype;
begin
  perform public.airvalet_sms_require_ops();
  select * into v_pax from public.passengers p where p.id = p_passenger_id;
  if not found then return query select 'PASSENGER_NOT_FOUND'::text, null::text; return; end if;
  v_phone := public.airvalet_sms_normalize_phone(v_pax.phone);
  if v_phone is null then return query select 'INVALID_PHONE'::text, null::text; return; end if;
  perform pg_advisory_xact_lock(hashtextextended('airvalet_sms:' || v_phone, 0));
  if exists (select 1 from public.airvalet_sms_enrollments e join public.passengers o on o.id = e.passenger_id
              where e.phone_e164 = v_phone and e.passenger_id <> p_passenger_id
                and o.status not in ('DELIVERED', 'ARCHIVED'))
     and public.airvalet_sms_has_consent(v_phone) then
    return query select 'OTHER_TICKET_CONSENTED'::text, v_phone; return;
  end if;
  insert into public.airvalet_sms_consents (phone_e164, passenger_id, status, method, recorded_by)
  values (v_phone, p_passenger_id, 'revoked', 'checkin_declined', auth.uid());
  return query select 'RECORDED'::text, v_phone;
end;
$function$;

create or replace function public.airvalet_sms_staff_opt_out(p_passenger_id bigint)
returns table(result text, phone_e164 text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_phone text;
  v_pax   public.passengers%rowtype;
begin
  perform public.airvalet_sms_require_ops();
  select * into v_pax from public.passengers p where p.id = p_passenger_id;
  if not found then return query select 'PASSENGER_NOT_FOUND'::text, null::text; return; end if;
  v_phone := public.airvalet_sms_normalize_phone(v_pax.phone);
  if v_phone is null then return query select 'INVALID_PHONE'::text, null::text; return; end if;
  -- same per-phone lock as a STOP keyword: waits for (then blocks) a send being claimed right now
  perform pg_advisory_xact_lock(hashtextextended('airvalet_sms:' || v_phone, 0));
  insert into public.airvalet_sms_opt_outs as o (phone_e164, opted_out, last_keyword, source, updated_at)
  values (v_phone, true, null, 'staff_manual', now())
  on conflict on constraint airvalet_sms_opt_outs_pkey do update set opted_out = true, source = 'staff_manual', updated_at = now();
  insert into public.airvalet_sms_consents (phone_e164, passenger_id, status, method, recorded_by)
  values (v_phone, p_passenger_id, 'revoked', 'staff_manual', auth.uid());
  return query select 'OPTED_OUT'::text, v_phone;
end;
$function$;

revoke all on function public.airvalet_sms_record_decline(bigint) from public, anon;
revoke all on function public.airvalet_sms_staff_opt_out(bigint) from public, anon;
grant execute on function public.airvalet_sms_record_decline(bigint) to authenticated;
grant execute on function public.airvalet_sms_staff_opt_out(bigint) to authenticated;
commit;
