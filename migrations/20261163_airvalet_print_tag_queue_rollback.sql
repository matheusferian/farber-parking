-- Rollback of 20261163: remove queued key tags and the extra columns; restore the old checks.
begin;
set local lock_timeout = '5s';
delete from public.airvalet_print_jobs where kind = 'tag';
alter table public.airvalet_print_jobs drop constraint airvalet_print_jobs_kind_check;
alter table public.airvalet_print_jobs add constraint airvalet_print_jobs_kind_check check (kind = any (array['am','pm']));
alter table public.airvalet_print_jobs drop constraint airvalet_print_jobs_status_check;
alter table public.airvalet_print_jobs add constraint airvalet_print_jobs_status_check check (status = any (array['sent','printed','failed','empty']));
alter table public.airvalet_print_jobs drop column if exists soap, drop column if exists ticket, drop column if exists created_by;
commit;
