-- Key tag sent to the hangar iPad (owner 2026-12-05: "manda pelo ipad" — print a key tag from anywhere).
-- A staff member queues the tag (printer-poll {action:'queue'}); the KIOSK iPad, which already asks
-- printer-poll every minute (8–12 / 14–20 ET) for the flight slips, gets it and prints it on the hangar printer.
--   kind 'tag', status 'queued' → 'sent' (claimed 3 min) → 'printed' / 'failed'; soap = the tag as the app prints it.
-- Rollback: 20261163_airvalet_print_tag_queue_rollback.sql
begin;
set local lock_timeout = '5s';
alter table public.airvalet_print_jobs add column if not exists soap text;
alter table public.airvalet_print_jobs add column if not exists ticket text;
alter table public.airvalet_print_jobs add column if not exists created_by text;
alter table public.airvalet_print_jobs drop constraint airvalet_print_jobs_kind_check;
alter table public.airvalet_print_jobs add constraint airvalet_print_jobs_kind_check check (kind = any (array['am','pm','tag']));
alter table public.airvalet_print_jobs drop constraint airvalet_print_jobs_status_check;
alter table public.airvalet_print_jobs add constraint airvalet_print_jobs_status_check check (status = any (array['queued','sent','printed','failed','empty']));
commit;
