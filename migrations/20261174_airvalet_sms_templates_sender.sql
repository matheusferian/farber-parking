-- 20261174 — owner 2026-12-09: keep the Twilio-registered sender. Every template starts with "Makers Air Valet:"
-- (campaign VERIFIED on MG9f8e…281f; samples start "Makers Air Valet:"). Same text after the prefix.
-- Before: bodies start "Farber Parking:"; brand check accepts only that. Rollback: 20261174_..._rollback.sql
begin;
alter table public.airvalet_sms_templates drop constraint if exists airvalet_sms_templates_brand;
alter table public.airvalet_sms_templates add constraint airvalet_sms_templates_brand
  check (body ~ '^(Makers Air Valet|Farber Parking)[:, ]');
update public.airvalet_sms_templates
   set body = regexp_replace(body, '^Farber Parking:', 'Makers Air Valet:'),
       default_body = case when default_body is null then null else regexp_replace(default_body, '^Farber Parking:', 'Makers Air Valet:') end
 where body ~ '^Farber Parking:';
commit;
