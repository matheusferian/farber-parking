-- Rollback of 20261165 (deploy staff-alert from 494774b first). Keeps the table of 20261164.
drop function if exists public.airvalet_sms_scheduled_deliver(bigint);
drop function if exists public.airvalet_sms_scheduled_claim();
delete from public.airvalet_sms_scheduled where message_type <> 'REPLY';
alter table public.airvalet_sms_scheduled drop constraint if exists airvalet_sms_scheduled_kind_check,
  drop constraint if exists airvalet_sms_scheduled_after_check;
alter table public.airvalet_sms_scheduled alter column body set not null;
alter table public.airvalet_sms_scheduled add constraint airvalet_sms_scheduled_body_check check (char_length(body) between 16 and 480 and body like 'Farber Parking:%');
alter table public.airvalet_sms_scheduled drop column if exists message_type, drop column if exists after_leg,
  drop column if exists after_minutes, drop column if exists deliver_at_customs;
-- then re-run the claim function from 20261164.
