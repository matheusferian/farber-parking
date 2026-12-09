-- Back to 20261149: v1 RPC only, the old purge, no tail / dep_at. makers-sync falls back to delete + insert by itself.
begin;
set local lock_timeout = '5s';
drop function if exists public.airvalet_makers_names_get_v2(text);
drop function if exists public.airvalet_makers_names_put(date, jsonb, boolean);
select cron.unschedule(jobid) from cron.job where jobname = 'airvalet-makers-names-purge';
select cron.schedule('airvalet-makers-names-purge', '*/15 * * * *', $$
  delete from public.airvalet_makers_names
   where service_date < (now() at time zone 'America/New_York')::date
      or (service_date = (now() at time zone 'America/New_York')::date and dep_time ~ '^([01]?\d|2[0-3]):[0-5]\d$'
          and service_date + dep_time::time + interval '30 minutes' < now() at time zone 'America/New_York')$$);
alter table public.airvalet_makers_names drop constraint if exists airvalet_makers_names_tail_check;
alter table public.airvalet_makers_names drop column if exists dep_at;
alter table public.airvalet_makers_names drop column if exists tail;
commit;
