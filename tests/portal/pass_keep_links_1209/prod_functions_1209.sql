-- Production definitions on 2026-12-09 (pg_get_functiondef, read-only dump): the base the 20261177 tests run on.
CREATE OR REPLACE FUNCTION public.airvalet_pass_new_token()
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_alpha constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_token text := '';
  v_bytes bytea;
  b int;
  i int;
begin
  while length(v_token) < 17 loop
    v_bytes := extensions.gen_random_bytes(32);
    for i in 0..31 loop
      b := get_byte(v_bytes, i);
      if b < 248 then
        v_token := v_token || substr(v_alpha, (b % 62) + 1, 1);
        exit when length(v_token) = 17;
      end if;
    end loop;
  end loop;
  return v_token;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.airvalet_pass_hit(p_bucket text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v integer;
begin
  -- r:<link>:<day> and m:<link>:<hour>: the name already carries its period.
  if p_bucket like 'r:%' or p_bucket like 'm:%' then
    if random() < 0.02 then
      delete from public.airvalet_pass_rate_long l where l.first_hit < now() - interval '26 hours';
    end if;
    insert into public.airvalet_pass_rate_long (bucket, hits) values (p_bucket, 1)
    on conflict (bucket) do update set hits = public.airvalet_pass_rate_long.hits + 1
    returning hits into v;
    return v;
  end if;
  insert into public.airvalet_pass_rate (bucket, window_start, hits)
  values (p_bucket, date_bin('10 minutes', now(), timestamptz '2000-01-01'), 1)
  on conflict (bucket, window_start) do update set hits = public.airvalet_pass_rate.hits + 1
  returning hits into v;
  return v;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.airvalet_portal_resolve(p_token text, p_client text, OUT o_state text, OUT o_link_id bigint, OUT o_passenger_id bigint)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_client_max   constant int := 600;   -- audit 1106: a shared FBO Wi-Fi (one IP) with several open passes
  c_client_fails constant int := 8;
  c_global_fails constant int := 2000;
  v_client text := coalesce(nullif(p_client, ''), 'none');
  v_win    timestamptz := date_bin('10 minutes', now(), timestamptz '2000-01-01');
  v_link   public.airvalet_pass_links%rowtype;
  v_p      public.passengers%rowtype;
  v_ok     boolean := false;
begin
  if random() < 0.01 then
    delete from public.airvalet_pass_rate r where r.window_start < now() - interval '1 hour';
  end if;
  if public.airvalet_pass_hit('c:' || v_client) > c_client_max then
    o_state := 'limited'; return;
  end if;
  if not coalesce((select s.portal_enabled from public.airvalet_portal_settings s), false) then
    o_state := 'expired'; return;  -- dark launch: indistinguishable from an unknown link
  end if;
  if p_token ~ '^[A-Za-z0-9]{17}$' then
    select * into v_link from public.airvalet_pass_links l
     where l.token_hash = extensions.digest(p_token, 'sha256') and l.revoked_at is null;
    if found then
      select * into v_p from public.passengers p where p.id = v_link.passenger_id;
      v_ok := found and v_p.status <> 'ARCHIVED'
        and (case when v_link.expires_at is not null then now() < v_link.expires_at
                  else v_p.status in ('PENDING', 'NO DATE') end);
    end if;
  end if;
  if not v_ok then
    -- audit 1106: too many wrong links from this client block only further wrong links, never a valid pass
    if coalesce((select r.hits from public.airvalet_pass_rate r where r.bucket = 'f:' || v_client and r.window_start = v_win), 0) >= c_client_fails then
      o_state := 'limited'; return;
    end if;
    perform public.airvalet_pass_hit('f:' || v_client);
    o_state := case when public.airvalet_pass_hit('f:*') > c_global_fails then 'limited' else 'expired' end;
    return;
  end if;
  o_state := 'ok'; o_link_id := v_link.id; o_passenger_id := v_p.id;
end $function$
;

CREATE OR REPLACE FUNCTION public.airvalet_pass_revoke(p_passenger_id bigint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n int;
begin
  if public.current_user_role() is null
     or not (public.current_user_role() = any (array['ADMIN','IPAD_OPS','IPHONE_OPS','MANAGER']::public.account_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'staff', revoked_by = auth.uid()
   where l.passenger_id = p_passenger_id and l.revoked_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.airvalet_pass_on_passenger_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status = 'DELIVERED' and old.status is distinct from 'DELIVERED' then
    update public.airvalet_pass_links l
       set expires_at = now() + interval '7 days'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if old.status = 'DELIVERED' and new.status in ('PENDING', 'NO DATE') then
    update public.airvalet_pass_links l set expires_at = null
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if new.status = 'ARCHIVED' and old.status is distinct from 'ARCHIVED' then
    update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'archived'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  if new.phone is distinct from old.phone then
    update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'phone_changed'
     where l.passenger_id = new.id and l.revoked_at is null;
  end if;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.airvalet_pass_mint(p_passenger_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
  v_token  text;
begin
  select p.status into v_status from public.passengers p where p.id = p_passenger_id for update;
  if not found or v_status not in ('PENDING', 'NO DATE', 'DELIVERED') then return null; end if;
  -- Only tickets enrolled in the Twilio program (new check-ins) get a link.
  if not exists (select 1 from public.airvalet_sms_enrollments e where e.passenger_id = p_passenger_id) then return null; end if;
  update public.airvalet_pass_links l set revoked_at = now(), revoke_reason = 'rotated'
   where l.passenger_id = p_passenger_id and l.revoked_at is null;
  loop
    v_token := public.airvalet_pass_new_token();
    begin
      insert into public.airvalet_pass_links (token_hash, passenger_id, expires_at)
      values (extensions.digest(v_token, 'sha256'), p_passenger_id,
              case when v_status = 'DELIVERED' then now() + interval '7 days' end);
      return v_token;
    exception when unique_violation then
      null; -- 2^-101 collision: draw again
    end;
  end loop;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.airvalet_pass_restore_after_failed_send(p_passenger_id bigint, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_new public.airvalet_pass_links%rowtype; v_old_id bigint;
begin
  select * into v_new from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.token_hash = extensions.digest(p_token, 'sha256') and l.revoked_at is null
   for update;
  if not found then return false; end if;
  select l.id into v_old_id from public.airvalet_pass_links l
   where l.passenger_id = p_passenger_id and l.id <> v_new.id and l.revoke_reason = 'rotated' and l.revoked_at = v_new.created_at
   order by l.id desc limit 1 for update;
  update public.airvalet_pass_links set revoked_at = now(), revoke_reason = 'rotated' where id = v_new.id;
  if v_old_id is null then return false; end if;
  update public.airvalet_pass_links set revoked_at = null, revoke_reason = null where id = v_old_id
     and (expires_at is null or expires_at > now());
  return found;
end $function$
;

create trigger airvalet_pass_passenger_change after update of status, phone on public.passengers for each row execute function public.airvalet_pass_on_passenger_change();
