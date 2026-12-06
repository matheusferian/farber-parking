-- Rollback of 20261164: deploy staff-alert without sendScheduledSms first.
drop function if exists public.airvalet_sms_scheduled_claim();
drop table if exists public.airvalet_sms_scheduled;
