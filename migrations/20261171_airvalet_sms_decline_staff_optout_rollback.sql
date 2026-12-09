-- Rollback of 20261171_airvalet_sms_decline_staff_optout.sql.
-- Consent and opt-out rows already written are KEPT (they are the proof of the passenger's choice, TCPA 4 years);
-- only the two functions go. The wider method check stays while such rows exist.
begin;
drop function if exists public.airvalet_sms_record_decline(bigint);
drop function if exists public.airvalet_sms_staff_opt_out(bigint);
do $$ begin
  if not exists (select 1 from public.airvalet_sms_consents where method in ('checkin_declined', 'staff_manual')) then
    alter table public.airvalet_sms_consents drop constraint if exists airvalet_sms_consents_method_check;
    alter table public.airvalet_sms_consents add constraint airvalet_sms_consents_method_check
      check (method in ('checkin_attendant', 'keyword_start', 'keyword_stop', 'twilio_21610'));
  end if;
end $$;
commit;
