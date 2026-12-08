-- Owner 2026-12-08 ("deixar a TV o mais leve possível"): the TV downloaded the whole passengers table (~3,900 rows,
-- 4 requests) every minute. This returns only what TV Mode can show: every car still with us (not DELIVERED /
-- ARCHIVED), anything with activity in the last 15 days (check-in, delivery, return date, created), and Customs
-- deliveries whose gratuity reminder is still open. Same columns and same access rule as get_tv_mode_passengers()
-- (which stays as the fallback). Verified 2026-12-08: identical TV view model and pages, 176 rows instead of 3,930.
create or replace function public.get_tv_mode_passengers_lite()
returns table(id bigint, ts text, name text, ticket text, ret text, car text, color text, loc text, status text,
  deldate text, delivery_type text, checkin_date timestamptz, checkout_date timestamptz, return_flight text,
  departure_time text, not_returning_with_makers_air boolean, welcome_back_sent_at timestamptz,
  customs_welcome_sent boolean, customs_gratuity_sent boolean, customs_gratuity_dismissed boolean,
  delivery_at_customs boolean, carwash_status text, return_operator text, customs_exception_requested_at timestamptz,
  key_with_guest boolean)
language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_role public.account_role;
begin
  if auth.uid() is null then
    raise exception 'get_tv_mode_passengers_lite: authentication required';
  end if;
  v_role := public.current_user_role();
  if v_role is null or v_role not in ('ADMIN', 'IPAD_OPS', 'IPHONE_OPS', 'TV_ONLY', 'MANAGER') then
    raise exception 'get_tv_mode_passengers_lite: role not permitted';
  end if;
  return query
  select
    p.id, p.ts, p.name, p.ticket, p.ret, p.car, p.color, p.loc, p.status,
    p.deldate, p.delivery_type, p.checkin_date, p.checkout_date, p.return_flight,
    p.departure_time, p.not_returning_with_makers_air, p.welcome_back_sent_at,
    p.customs_welcome_sent, p.customs_gratuity_sent, p.customs_gratuity_dismissed,
    p.delivery_at_customs, p.carwash_status, p.return_operator, p.customs_exception_requested_at,
    p.key_with_guest
  from public.passengers p
  where p.status not in ('DELIVERED','ARCHIVED') or p.created_at > now() - interval '15 days' or p.checkin_date > now() - interval '15 days' or p.checkout_date > now() - interval '15 days' or (p.ret ~ '^\d{1,2}/\d{1,2}/\d{4}$' and to_date(p.ret,'MM/DD/YYYY') >= (now() at time zone 'America/New_York')::date - 15) or (p.deldate ~ '^\d{1,2}/\d{1,2}/\d{4}$' and to_date(p.deldate,'MM/DD/YYYY') >= (now() at time zone 'America/New_York')::date - 15) or (p.delivery_type = 'CUSTOMS' and p.customs_welcome_sent is true and p.customs_gratuity_sent is not true and p.customs_gratuity_dismissed is not true)
  order by p.id asc;
end;
$function$;
revoke all on function public.get_tv_mode_passengers_lite() from public, anon;
grant execute on function public.get_tv_mode_passengers_lite() to authenticated;
