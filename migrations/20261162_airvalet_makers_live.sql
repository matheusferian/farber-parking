-- Makers live board (owner 2026-12-05: "colocar tudo em real time na TV… com delay de 5 minutos", today AND
-- tomorrow; "se algum passageiro que tiver carro cancelar ou mudar o voo, eu preciso que isso seja rastreado").
--   • cron 'makers-live' every 5 min → makers-sync {"live":true}: today + tomorrow, departures + arrivals
--     (4 read-only searches a day). The function works 5 AM–9 PM Fort Lauderdale and skips the slots of the
--     other robot runs. It replaces the 30-min quick check ('makers-watch' is paused, not removed).
--   • airvalet_makers_board(): departures, arrivals and our guests follow the NEWEST reading of the day
--     (live or full); 'live_at' = time of that reading; 'recent' = what changed in the last 60 minutes
--     (departures: counts only, no names; moves: only our own guests with a car here, as the app already shows).
-- Rollback: 20261162_airvalet_makers_live_rollback.sql
begin;
set local lock_timeout = '5s';

select cron.schedule('makers-live', '*/5 * * * *', $cmd$
  select net.http_post(
    url := 'https://sfewtirvqhrpanwhbchd.supabase.co/functions/v1/makers-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'aircraft_tracking_platform_jwt'),
      'X-Makers-Sync-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'makers_sync_secret')
    ),
    body := '{"live":true}'::jsonb,
    timeout_milliseconds := 120000
  );
$cmd$);
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'makers-watch';

create or replace function public.airvalet_makers_board()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_today date := (now() at time zone 'America/New_York')::date; v jsonb := '{}'::jsonb; d date;
        s_at timestamptz; s_res jsonb; l_at timestamptz; l_res jsonb; w_at timestamptz; w_res jsonb;
        b_at timestamptz; b_res jsonb; v_in jsonb; v_m jsonb; v_recent jsonb;
begin
  if auth.uid() is null or public.current_user_role() is null
     or not (public.current_user_role() = any (array['ADMIN','IPAD_OPS','IPHONE_OPS','MANAGER','TV_ONLY']::public.account_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  foreach d in array array[v_today, v_today + 1] loop
    s_at := null; s_res := null; l_at := null; l_res := null; w_at := null; w_res := null;
    select m.created_at, m.result into s_at, s_res
      from public.airvalet_manifest_scans m
     where m.usage->>'mode' = 'makers_sync' and coalesce((m.usage->>'ok')::boolean, false) and m.service_date = d
     order by m.created_at desc limit 1;
    -- Owner 2026-12-05: the live reading (every 5 min) when it is newer than the last full run.
    select m.created_at, m.result into l_at, l_res
      from public.airvalet_manifest_scans m
     where m.usage->>'mode' = 'makers_live' and coalesce((m.usage->>'ok')::boolean, false) and m.service_date = d
       and jsonb_typeof(m.result->'outbound') = 'array' and jsonb_typeof(m.result->'board') = 'array'
     order by m.created_at desc limit 1;
    if s_at is null and l_at is null then continue; end if;
    if l_at is not null and (s_at is null or l_at > s_at) then b_at := l_at; b_res := l_res; else b_at := s_at; b_res := s_res; end if;
    v_in := coalesce(b_res->'inbound', '[]'::jsonb);
    v_m := coalesce(case when b_res ? 'board' then b_res->'board' else b_res->'matches' end, '[]'::jsonb);
    -- Owner 2026-11-18: today's arrivals also follow the 30-min quick check when it is the newest reading.
    if d = v_today then
      select m.created_at, m.result into w_at, w_res
        from public.airvalet_manifest_scans m
       where m.usage->>'mode' = 'makers_watch' and coalesce((m.usage->>'ok')::boolean, false) and m.service_date = d
         and m.result ? 'board' and m.created_at > b_at
       order by m.created_at desc limit 1;
      if w_at is not null and jsonb_typeof(w_res->'inbound') = 'array' and jsonb_typeof(w_res->'board') = 'array' then
        v_in := w_res->'inbound'; v_m := w_res->'board';
      end if;
    end if;
    -- What changed in the last 60 minutes (live readings): departures by flight (counts only) and our guests' moves.
    select jsonb_build_object(
             'departures', coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'items', m.result->'changes'->'items'))
                             filter (where jsonb_array_length(coalesce(m.result->'changes'->'items', '[]'::jsonb)) > 0), '[]'::jsonb),
             'moves', coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'items',
                             (select jsonb_agg(x - 'route') from jsonb_array_elements(m.result->'moves') x)))
                             filter (where jsonb_array_length(coalesce(m.result->'moves', '[]'::jsonb)) > 0), '[]'::jsonb))
      into v_recent
      from public.airvalet_manifest_scans m
     where m.usage->>'mode' = 'makers_live' and coalesce((m.usage->>'ok')::boolean, false) and m.service_date = d
       and m.created_at > now() - interval '60 minutes';
    v := v || jsonb_build_object(case when d = v_today then 'today' else 'tomorrow' end, jsonb_build_object(
      'date', d, 'at', coalesce(s_at, b_at), 'live_at', b_at, 'live', l_at is not null and b_at = l_at, 'in_at', coalesce(w_at, b_at),
      'outbound', coalesce((select jsonb_agg(f - 'ids') from jsonb_array_elements(coalesce(b_res->'outbound', '[]'::jsonb)) f), '[]'::jsonb),
      'first_outbound', coalesce((select jsonb_agg(jsonb_build_object('flight', f->'flight', 'route', f->'route', 'pax', f->'pax'))
                  from jsonb_array_elements(coalesce((select m0.result->'outbound' from public.airvalet_manifest_scans m0
                    where m0.usage->>'mode' in ('makers_sync', 'makers_live') and coalesce((m0.usage->>'ok')::boolean, false) and m0.service_date = d
                      -- readings before the pet fix (owner 2026-11-07) counted pets; key version 3 = people only.
                      and coalesce((m0.result->>'kv')::int, 0) >= 3
                    order by m0.created_at asc limit 1), '[]'::jsonb)) f), '[]'::jsonb),
      'inbound', coalesce((select jsonb_agg(jsonb_build_object('flight', f->'flight', 'route', f->'route', 'tail', f->'tail', 'time', f->'time',
                    'dep', f->'dep', 'pax', f->'pax', 'ascend', f->'ascend'))
                  from jsonb_array_elements(v_in) f where coalesce((f->>'pax')::int, 0) > 0), '[]'::jsonb),
      'changes', case when jsonb_typeof(s_res->'changes') = 'object'
                      then jsonb_build_object('since', s_res->'changes'->'since', 'items', coalesce(s_res->'changes'->'items', '[]'::jsonb)) end,
      'recent', v_recent,
      'origins', coalesce((
        select jsonb_agg(jsonb_build_object('passenger_id', x->'passenger_id', 'flight', x->>'flight_number', 'route', x->>'route',
                 'registration', x->>'registration', 'arrival_time', x->>'arrival_time', 'ascend', coalesce((x->>'ascend')::boolean, false),
                 'dep_time', (select f->>'dep' from jsonb_array_elements(v_in) f
                               where f->>'flight' = x->>'flight_number' limit 1)))
          from jsonb_array_elements(v_m) x
         where x->>'kind' <> 'surname_only'), '[]'::jsonb)));
  end loop;
  return v;
end $function$;

commit;
