create or replace function public.t_eq(label text, got anyelement, want anyelement) returns text language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  return 'ok  ' || label;
end $$;
create or replace function public.t_active(pid bigint) returns int language sql as $$ select count(*)::int from public.airvalet_pass_links where passenger_id = pid and revoked_at is null $$;
create or replace function public.t_state(tok text) returns text language sql as $$ select o_state from public.airvalet_portal_resolve(tok, 'test-client') $$;
create or replace function public.t_state(tok text) returns text language sql as $$ select o_state from public.airvalet_portal_resolve(tok, 'tc-' || gen_random_uuid()) $$;
create or replace function public.t_state_c(tok text, c text) returns text language sql as $$ select o_state from public.airvalet_portal_resolve(tok, c) $$;
