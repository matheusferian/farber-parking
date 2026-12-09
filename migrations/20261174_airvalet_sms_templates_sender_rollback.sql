-- Rollback of 20261174: bodies back to "Farber Parking:", brand check back to "Farber Parking" only.
begin;
update public.airvalet_sms_templates
   set body = regexp_replace(body, '^Makers Air Valet:', 'Farber Parking:'),
       default_body = case when default_body is null then null else regexp_replace(default_body, '^Makers Air Valet:', 'Farber Parking:') end
 where body ~ '^Makers Air Valet:';
alter table public.airvalet_sms_templates drop constraint if exists airvalet_sms_templates_brand;
alter table public.airvalet_sms_templates add constraint airvalet_sms_templates_brand check (body ~ '^Farber Parking[:, ]');
commit;
