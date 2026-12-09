-- Minimal stand-in schema for the 20261177 tests (throwaway local Postgres only; NEVER run against Supabase).
do $$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $$;
create schema extensions; create extension pgcrypto schema extensions;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create type public.account_role as enum ('ADMIN','MANAGER','IPAD_OPS','IPHONE_OPS','VALET');
-- test stand-in for current_user_role() (prod reads user_profiles / sso_sessions)
create function public.current_user_role() returns public.account_role language sql stable as $$ select nullif(current_setting('test.role', true), '')::public.account_role $$;
create table public.passengers (id bigint primary key, status text not null, phone text);
create table public.airvalet_sms_enrollments (id bigserial primary key, passenger_id bigint not null);
create table public.airvalet_pass_links (
  id bigserial primary key, token_hash bytea not null unique, passenger_id bigint not null references public.passengers(id),
  created_at timestamptz not null default now(), expires_at timestamptz, revoked_at timestamptz, revoke_reason text, revoked_by uuid,
  first_opened_at timestamptz, last_opened_at timestamptz, open_count int not null default 0, gratuity_clicks int not null default 0,
  first_gratuity_click_at timestamptz, last_gratuity_click_at timestamptz);
create unique index airvalet_pass_links_one_active on public.airvalet_pass_links (passenger_id) where revoked_at is null;
-- production view (20261010): one row per active link
create view public.airvalet_sms_pass_status with (security_invoker = true) as
select l.passenger_id, l.created_at, l.expires_at, l.first_opened_at, l.last_opened_at, l.open_count,
       (l.expires_at is null or now() < l.expires_at) as active
  from public.airvalet_pass_links l where l.revoked_at is null;
create table public.airvalet_pass_rate (bucket text, window_start timestamptz, hits int not null default 0, primary key (bucket, window_start));
create table public.airvalet_pass_rate_long (bucket text primary key, hits int not null default 0, first_hit timestamptz not null default now());
create table public.airvalet_portal_settings (id boolean primary key default true, portal_enabled boolean);
insert into public.airvalet_portal_settings values (true, true);
