-- v2-C 2026-12-09 (NOT applied — owner OK first). Check-in name list, version 2:
--  1. tail (plane registration) and dep_at (departure as a real time, Fort Lauderdale) per row.
--  2. airvalet_makers_names_put: the robot replaces one day's list in ONE step (service role only), from the
--     full run and the 5-minute live reading. An empty list never wipes the day unless p_allow_empty (full run).
--     Rows of flights that left more than 30 min ago are not written back.
--  3. airvalet_makers_names_get_v2(p_ver): same people as v1 (today + tomorrow, ops roles, never the TV), plus the
--     2-letter tail and dep_at; a flight is hidden once Spidertracks sees its plane leave FXE (departed after the
--     scheduled time - 30 min, outbound, > 3 nm) or 30 min after its scheduled time. p_ver = the version the
--     phone already has → {"same": true} (nothing re-sent every 2 minutes).
--  Pós-crítica C #3: "time unsure" rows (two planes under one number) get dep_at = the LAST leg that number could
--     be (hide_time), only to hide and delete them; get_v2 sends it as hide_at, never as the time shown.
--  4. The purge keeps the SAME rule (D63: deleted 30 min after take-off, max one day); it also reads dep_at.
-- Retention is NOT longer than today (MB04 "+3 h" needs the owner's OK — not done here).
begin;
set local lock_timeout = '5s';

alter table public.airvalet_makers_names add column if not exists tail text not null default '';
alter table public.airvalet_makers_names add column if not exists dep_at timestamptz;
alter table public.airvalet_makers_names drop constraint if exists airvalet_makers_names_tail_check;
alter table public.airvalet_makers_names add constraint airvalet_makers_names_tail_check check (char_length(tail) <= 12);

create or replace function public.airvalet_makers_names_put(p_day date, p_rows jsonb, p_allow_empty boolean default false)
 returns integer language plpgsql security definer set search_path to ''
as $function$
declare v_today date := (now() at time zone 'America/New_York')::date; v_n integer;
begin
  if p_day is null or p_day < v_today or p_day > v_today + 1 then return -1; end if;
  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array' then return -1; end if;
  if jsonb_array_length(p_rows) = 0 and not coalesce(p_allow_empty, false) then return -1; end if;
  if jsonb_array_length(p_rows) > 2000 then return -1; end if;
  delete from public.airvalet_makers_names where service_date < v_today;
  delete from public.airvalet_makers_names where service_date = p_day;
  insert into public.airvalet_makers_names (service_date, name, flight, dep_time, dest, tail, dep_at)
  select p_day, y.name, y.flight, y.dep_time, y.dest, y.tail, y.dep_at
    from (select x.*, case when x.eff ~ '^([01]?\d|2[0-3]):[0-5]\d$' then (p_day + x.eff::time) at time zone 'America/New_York' end as dep_at
            from (select distinct on (upper(btrim(e->>'name')), coalesce(e->>'flight', ''))
                         left(upper(btrim(e->>'name')), 80) as name, left(coalesce(e->>'flight', ''), 12) as flight,
                         left(coalesce(e->>'dep_time', ''), 8) as dep_time, left(coalesce(e->>'dest', ''), 8) as dest,
                         left(upper(coalesce(e->>'tail', '')), 12) as tail,
                         case when coalesce(e->>'dep_time', '') ~ '^([01]?\d|2[0-3]):[0-5]\d$' then e->>'dep_time' else left(coalesce(e->>'hide_time', ''), 8) end as eff
                    from jsonb_array_elements(p_rows) e
                   where jsonb_typeof(e) = 'object' and char_length(btrim(coalesce(e->>'name', ''))) between 2 and 80) x) y
   where y.dep_at is null or y.dep_at + interval '30 minutes' >= now();
  get diagnostics v_n = row_count;
  return v_n;
end $function$;
revoke all on function public.airvalet_makers_names_put(date, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.airvalet_makers_names_put(date, jsonb, boolean) to service_role;

create or replace function public.airvalet_makers_names_get_v2(p_ver text default '')
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare v_today date := (now() at time zone 'America/New_York')::date; v_rows jsonb; v_ver text;
begin
  perform public.airvalet_portal_require_ops();
  select coalesce(jsonb_agg(jsonb_build_object('d', case when n.service_date = v_today then 0 else 1 end,
           'name', n.name, 'flight', n.flight, 'time', n.dep_time, 'dest', n.dest, 'tail', right(n.tail, 2),
           'dep_at', case when n.dep_time ~ '^([01]?\d|2[0-3]):[0-5]\d$' then n.dep_at end,
           'hide_at', case when n.dep_time ~ '^([01]?\d|2[0-3]):[0-5]\d$' then null else n.dep_at end)
           order by n.service_date, n.dep_time, n.name), '[]'::jsonb)
    into v_rows
    from public.airvalet_makers_names n
   where n.service_date in (v_today, v_today + 1)
     and (n.dep_at is null or n.dep_at + interval '30 minutes' >= now())
     and not (n.service_date = v_today and n.dep_at is not null and n.tail <> '' and exists (
           select 1 from public.airvalet_spider_state s
            where s.registration = n.tail and s.departed_at is not null
              and s.departed_at >= n.dep_at - interval '30 minutes' and s.departed_at <= now()
              and not s.inbound and s.dist_fxe_nm > 3));
  v_ver := md5(v_rows::text);
  if coalesce(p_ver, '') = v_ver then return jsonb_build_object('same', true, 'ver', v_ver); end if;
  return jsonb_build_object('ver', v_ver, 'rows', v_rows);
end $function$;
revoke all on function public.airvalet_makers_names_get_v2(text) from public, anon;
grant execute on function public.airvalet_makers_names_get_v2(text) to authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'airvalet-makers-names-purge';
select cron.schedule('airvalet-makers-names-purge', '*/15 * * * *', $$
  delete from public.airvalet_makers_names
   where service_date < (now() at time zone 'America/New_York')::date
      or (dep_at is not null and dep_at + interval '30 minutes' < now())
      or (dep_at is null and service_date = (now() at time zone 'America/New_York')::date and dep_time ~ '^([01]?\d|2[0-3]):[0-5]\d$'
          and service_date + dep_time::time + interval '30 minutes' < now() at time zone 'America/New_York')$$);
commit;
