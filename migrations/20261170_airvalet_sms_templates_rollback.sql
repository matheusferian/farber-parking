-- Rollback of 20261170_airvalet_sms_templates.sql. The app falls back to its built-in quick replies.
begin;
drop trigger if exists airvalet_sms_templates_versions_ai on public.airvalet_sms_templates;
drop trigger if exists airvalet_sms_templates_guard_d   on public.airvalet_sms_templates;
drop trigger if exists airvalet_sms_templates_guard_iu  on public.airvalet_sms_templates;
drop table if exists public.airvalet_sms_template_versions;
drop table if exists public.airvalet_sms_templates;
drop function if exists public.airvalet_sms_templates_log_version();
drop function if exists public.airvalet_sms_templates_guard();
drop function if exists public.airvalet_sms_is_gsm7(text);
drop function if exists public.airvalet_sms_links_ok(text);
drop function if exists public.airvalet_sms_segment_count(text);
commit;
