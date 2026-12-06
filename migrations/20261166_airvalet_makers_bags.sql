-- Owner 2026-12-06: "monitorar a planilha (Hangar 11-19 Luggage Sheet, Makers SharePoint) pra saber quantos
-- passageiros faltam chegar de cada voo" + "a informação oficial da quantidade de passageiros tem que vir do
-- makerssuite" + "quando todos os passageiros estiverem aqui colocar READY (piscando) e depois segue os status normal".
-- A reader (owner's logged-in browser; later the Mac mini) pushes, every 2 min, ONLY counts per flight:
-- how many rows are checked (arrived) and how many rows the sheet lists. NEVER names (SECURITY.md).
-- The total shown on the TV stays the Makers Suite pax; this table only says how many are here.

create table if not exists public.airvalet_makers_bags (
  day        date not null,
  flight     text not null,
  dep_time   text not null default '',     -- 'HH:MM' 24h from the sheet ('' if unreadable)
  sheet      text,
  arrived    int  not null check (arrived >= 0 and arrived <= 200),
  listed     int  not null check (listed >= 0 and listed <= 200),
  updated_at timestamptz not null default now(),
  primary key (day, flight, dep_time)
);
alter table public.airvalet_makers_bags enable row level security;
revoke all on public.airvalet_makers_bags from anon, authenticated;

-- One secret for the reader, stored only as its sha256.
create table if not exists public.airvalet_makers_bags_key (id int primary key default 1 check (id = 1), key_hash bytea not null);
alter table public.airvalet_makers_bags_key enable row level security;
revoke all on public.airvalet_makers_bags_key from anon, authenticated;

-- The reader replaces the whole day's counts in one go (a flight removed from the sheet disappears).
create or replace function public.airvalet_makers_bags_push(p_key text, p_day date, p_rows jsonb)
returns int language plpgsql security definer set search_path to '' as $$
declare v_today date := (now() at time zone 'America/New_York')::date; n int;
begin
  if p_key is null or not exists (select 1 from public.airvalet_makers_bags_key k where k.key_hash = extensions.digest(p_key, 'sha256')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_day is null or p_day < v_today - 1 or p_day > v_today + 1 or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 60 then
    raise exception 'bad input' using errcode = '22023';
  end if;
  delete from public.airvalet_makers_bags where day = p_day;
  insert into public.airvalet_makers_bags (day, flight, dep_time, sheet, arrived, listed)
  select p_day, x.flight, x.dep_time, min(x.sheet), least(200, sum(x.arrived)), least(200, sum(x.listed))
    from (select left(regexp_replace(r->>'flight', '[^0-9A-Za-z]', '', 'g'), 12) flight,
                 coalesce(substring(r->>'time' from '^\d{1,2}:\d{2}$'), '') dep_time, left(r->>'sheet', 30) sheet,
                 greatest(0, least(200, (r->>'arrived')::int)) arrived, greatest(0, least(200, (r->>'listed')::int)) listed
            from jsonb_array_elements(p_rows) r
           where coalesce(r->>'flight', '') ~ '[0-9]') x
   group by x.flight, x.dep_time;   -- the same flight twice in the sheet (two hangars) = one flight
  get diagnostics n = row_count;
  delete from public.airvalet_makers_bags where day < v_today - 3;
  return n;
end $$;
revoke all on function public.airvalet_makers_bags_push(text, date, jsonb) from public;
grant execute on function public.airvalet_makers_bags_push(text, date, jsonb) to anon, authenticated;

-- TV / app: today's counts (same roles as the Makers board).
create or replace function public.airvalet_makers_bags_today()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_today date := (now() at time zone 'America/New_York')::date;
begin
  if auth.uid() is null or public.current_user_role() is null
     or not (public.current_user_role() = any (array['ADMIN','IPAD_OPS','IPHONE_OPS','MANAGER','TV_ONLY']::public.account_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object('day', v_today,
    'updated_at', (select max(b.updated_at) from public.airvalet_makers_bags b where b.day = v_today),
    'flights', coalesce((select jsonb_agg(jsonb_build_object('flight', b.flight, 'time', b.dep_time, 'arrived', b.arrived, 'listed', b.listed))
                           from public.airvalet_makers_bags b where b.day = v_today), '[]'::jsonb));
end $$;
revoke all on function public.airvalet_makers_bags_today() from public, anon;
grant execute on function public.airvalet_makers_bags_today() to authenticated;
