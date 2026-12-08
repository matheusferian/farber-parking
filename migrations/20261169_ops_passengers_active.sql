-- Owner 2026-12-08 ("stress no ipad e nos iphones"): every open iPad / iPhone downloaded the WHOLE passengers
-- table (~3,900 rows, ~4.8 MB) every 30 s and on every realtime change. The app now loads the whole table when it
-- opens (and every 10 min), and the 30 s / realtime refresh asks only this: the cars that can still change on
-- screen — every car still with us, anything with activity in the last 15 days, open Customs tips (same rule as
-- get_tv_mode_passengers_lite). SECURITY INVOKER: the caller's own row-level security applies, exactly as when
-- it reads the table directly (TV_ONLY still sees nothing).
create or replace function public.get_ops_passengers_active()
returns setof public.passengers
language sql stable security invoker set search_path to 'public'
as $function$
  select p.* from public.passengers p
  where p.status not in ('DELIVERED','ARCHIVED') or p.created_at > now() - interval '15 days' or p.checkin_date > now() - interval '15 days' or p.checkout_date > now() - interval '15 days' or (p.ret ~ '^\d{1,2}/\d{1,2}/\d{4}$' and to_date(p.ret,'MM/DD/YYYY') >= (now() at time zone 'America/New_York')::date - 15) or (p.deldate ~ '^\d{1,2}/\d{1,2}/\d{4}$' and to_date(p.deldate,'MM/DD/YYYY') >= (now() at time zone 'America/New_York')::date - 15) or (p.delivery_type = 'CUSTOMS' and p.customs_welcome_sent is true and p.customs_gratuity_sent is not true and p.customs_gratuity_dismissed is not true)
  order by p.id asc;
$function$;
revoke all on function public.get_ops_passengers_active() from public, anon;
grant execute on function public.get_ops_passengers_active() to authenticated;
