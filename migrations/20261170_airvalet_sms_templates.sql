-- AirValet v2-B (owner 2026-12-08: "uma área para editar os templates"): quick replies the team taps in a
-- Messages conversation, editable by an ADMIN in AirValet > Messages > Templates.
-- NOT APPLIED. Waits for the owner. Until it is applied the app falls back to the 4 quick replies built into
-- index.html (QR_BUILTIN), same words and same conditions as v269: nothing changes for the team.
--
-- Not in this table: the automatic / button texts (CHECK_IN, VEHICLE_READY, VEHICLE_DELIVERED...) stay in
-- supabase/functions/_shared/sms/templates.ts (other session, approved in A2P). No automatic send reads this table.
-- The final text still goes through sendInboxReply -> send-sms (REPLY) or the valet pass chat; the server keeps
-- validating length, links, opt-out and consent as today.
--
-- Rules (BRIEF rules 4, 5, 10; HISTORICO D97-D99, D105; juridico JU14 without the name variable):
--   * body starts with "Farber Parking" (locked in the editor). While the app flag SMS_PREFIX_ON is false the
--     app sends quick replies WITHOUT the prefix, exactly as today (+16 characters needs the owner's OK).
--   * 1 segment (GSM-7 <= 160), no emoji / curly quotes, only known values, NO passenger name variable.
--   * links only farberos.com / farberparking.com; Makers reservations (954) 771-0330 only for MAKERS returns;
--     no lockbox codes.
--   * new rows are DRAFT (off); only ADMIN turns one on; system rows cannot be deleted or archived;
--     every change of text/title/status is kept in airvalet_sms_template_versions.
--   * read: ADMIN, MANAGER, IPAD_OPS, IPHONE_OPS see ACTIVE; ADMIN/MANAGER also DRAFT/ARCHIVED; TV_ONLY and
--     accounts without a role see nothing (fail-closed).
-- Based on the reviewed draft scratchpad/v2/mockups/messages/migration_sms_templates.sql (Postgres 17, 20 RLS /
-- trigger cases), changed: no name variable, 1 segment, seed without names, no car-wash text (D109: marketing).
-- Rollback: 20261170_airvalet_sms_templates_rollback.sql

begin;

-- ── 1. Contagem de segmentos (mesma regra de countSegments() em templates.ts e smsSegmentsEstimate() no app) ──
create or replace function public.airvalet_sms_segment_count(p_body text)
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  v_gsm  constant text := E'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&''()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  v_ext  constant text := '^{}\[~]|€';
  v_sept integer := 0;
  v_ch   text;
begin
  if p_body is null or p_body = '' then return 0; end if;
  foreach v_ch in array regexp_split_to_array(p_body, '') loop
    if strpos(v_gsm, v_ch) > 0 then v_sept := v_sept + 1;
    elsif strpos(v_ext, v_ch) > 0 then v_sept := v_sept + 2;
    else
      -- UCS-2 (emoji, aspas curvas, acento fora do GSM-7): 70 / 67 por segmento
      return case when char_length(p_body) <= 70 then 1 else ceil(char_length(p_body) / 67.0)::int end;
    end if;
  end loop;
  return case when v_sept <= 160 then 1 else ceil(v_sept / 153.0)::int end;
end $$;

-- true = só caracteres GSM-7 (+ extensão). Um único emoji / aspa curva derruba para UCS-2 (70 por segmento).
create or replace function public.airvalet_sms_is_gsm7(p_body text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  v_all constant text := E'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&''()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà' || '^{}\[~]|€';
  v_ch  text;
begin
  if p_body is null then return true; end if;
  foreach v_ch in array regexp_split_to_array(p_body, '') loop
    if strpos(v_all, v_ch) = 0 then return false; end if;
  end loop;
  return true;
end $$;

-- Links: a mesma regra do servidor (supabase/functions/_shared/sms/templates.ts LINK_RE + OWN_DOMAIN_RE).
-- Todo link achado precisa ser farberos.com ou farberparking.com (pega bit.ly/x e farberos.com.evil.io).
create or replace function public.airvalet_sms_links_ok(p_body text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not exists (
    select 1
    from regexp_matches(coalesce(p_body, ''),
      '\y(?:https?://[^[:space:]]+|www\.[^[:space:]]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|us|ly|me|app|info|biz|link|xyz|site|online)\y[^[:space:]]*)',
      'gi') as m
    where m[1] !~* '^(?:https?://)?(?:[a-z0-9-]+\.)*(?:farberos\.com|farberparking\.com)(?:[/?#:]|$)'
  );
$$;

-- ── 2. Tabela ──
create table if not exists public.airvalet_sms_templates (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique check (key ~ '^[a-z0-9_]{3,40}$'),
  title         text not null check (char_length(title) between 2 and 32),         -- rótulo do botão no chat
  category      text not null default 'GENERAL'
                check (category in ('RETURN','PICKUP','KEY','DELAY','AIRLINE','GENERAL')),
  body          text not null check (char_length(body) between 16 and 160),         -- 1 segmento
  default_body  text,                                                               -- só sistema: "Restaurar padrão"
  channel       text not null default 'BOTH' check (channel in ('SMS','CHAT','BOTH')),
  -- Para quem aparece (retorno do passageiro). Vazio = ninguém.
  applies_to    text[] not null default array['MAKERS','ASCEND','OTHER']
                check (applies_to <@ array['MAKERS','ASCEND','OTHER'] and cardinality(applies_to) > 0),
  -- Condição extra de contexto (o app só mostra o botão quando vale):
  --   ANY | NOT_ASCEND_RETURN (Ascend entrega a chave em mãos) | KEY_WITH_GUEST (day trip)
  --   | IN_CUSTODY (carro ainda conosco) | DELIVERED
  context_rule  text not null default 'ANY'
                check (context_rule in ('ANY','NOT_ASCEND_RETURN','KEY_WITH_GUEST','IN_CUSTODY','DELIVERED')),
  status        text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','ARCHIVED')),
  is_system     boolean not null default false,
  sort_order    integer not null default 100,
  version       integer not null default 1,
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid default auth.uid(),
  approved_at   timestamptz,                                                         -- quando ADMIN ativou
  approved_by   uuid,

  -- Marca registrada: todo SMS começa com "Farber Parking" (vale também para CHAT, mesma voz).
  constraint airvalet_sms_templates_brand check (body ~ '^Farber Parking[:, ]'),
  -- Tamanho: 1 segmento com o texto cru (D99: 2 segmentos só com OK do dono). O app confere também com as
  -- variáveis no pior caso (valores mais longos) e bloqueia o Save acima de 160.
  constraint airvalet_sms_templates_segments check (public.airvalet_sms_segment_count(body) <= 1),
  -- Sem emoji / aspas curvas: mantém GSM-7 (160 por segmento). Aspas retas e acentos GSM-7 passam.
  constraint airvalet_sms_templates_gsm7 check (public.airvalet_sms_is_gsm7(body)),
  -- Só variáveis conhecidas. NUNCA nome do passageiro (regra 10 do dono / D97: o telefone pode ser de outra
  -- pessoa da família). Não existe variável de nome.
  constraint airvalet_sms_templates_vars check (
    regexp_replace(body, '\{(ticket|hangar|time|return_date|car|flight|pickup_place|valet_phone)\}', '', 'g') !~ '[{}]'
  ),
  -- Links: só domínios próprios. (O servidor recusa os outros de qualquer jeito: LINK_NOT_ALLOWED.)
  constraint airvalet_sms_templates_links check (public.airvalet_sms_links_ok(body)),
  -- D105: resposta que diz onde está a chave nunca vai para quem volta com a Ascend.
  constraint airvalet_sms_templates_key_not_ascend check (
    body !~* '(key is on|key on the|\ytire\y|under the (mat|seat|visor))'
    or (not ('ASCEND' = any (applies_to)) and context_rule <> 'KEY_WITH_GUEST')
  ),
  -- Regra 5 do dono: telefone de reservas da Makers só para quem volta com a Makers.
  constraint airvalet_sms_templates_makers_phone check (
    body !~ '771-?0330' or applies_to = array['MAKERS']
  ),
  -- Nunca código de lockbox / senha em template.
  constraint airvalet_sms_templates_no_codes check (body !~* '(lockbox|code|c[oó]digo)\s*[:#]?\s*\d{3,}'),
  constraint airvalet_sms_templates_system_default check (not is_system or default_body is not null)
);

comment on table public.airvalet_sms_templates is
  'AirValet quick replies (staff-chosen, sent as REPLY). Server message wording stays in _shared/sms/templates.ts.';

create index if not exists airvalet_sms_templates_list_idx
  on public.airvalet_sms_templates (status, category, sort_order);

-- ── 3. Histórico de versões (quem mudou o quê) ──
create table if not exists public.airvalet_sms_template_versions (
  id           bigint generated always as identity primary key,
  template_id  uuid not null references public.airvalet_sms_templates(id) on delete cascade,
  version      integer not null,
  title        text not null,
  body         text not null,
  status       text not null,
  changed_at   timestamptz not null default now(),
  changed_by   uuid default auth.uid()
);
create index if not exists airvalet_sms_template_versions_tpl_idx
  on public.airvalet_sms_template_versions (template_id, changed_at desc);

-- ── 4. Regras que RLS sozinha não cobre (trigger) ──
create or replace function public.airvalet_sms_templates_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_role public.account_role := public.current_user_role();
begin
  -- Fora do app (migration/seed como postgres, ou service_role): sem JWT de usuário → passa direto.
  -- anon não chega aqui (sem GRANT). Só a role 'authenticated' passa pelas regras abaixo.
  if coalesce(auth.role(), '') <> 'authenticated' then
    if tg_op = 'DELETE' then return old; end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.is_system then
      raise exception 'SYSTEM_TEMPLATE_NOT_DELETABLE' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    -- Ninguém cria template de sistema pelo app; novo sempre nasce DRAFT.
    new.is_system   := false;
    new.default_body := null;
    new.version     := 1;
    new.created_by  := auth.uid();
    if new.status = 'ACTIVE' and v_role is distinct from 'ADMIN'::public.account_role then
      new.status := 'DRAFT';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- Campos de identidade de sistema são fixos.
    if old.is_system then
      new.key          := old.key;
      new.is_system    := true;
      new.default_body := old.default_body;
      if new.status = 'ARCHIVED' then
        raise exception 'SYSTEM_TEMPLATE_NOT_ARCHIVABLE' using errcode = 'P0001';
      end if;
      -- Texto de sistema: só ADMIN altera (MANAGER edita só os próprios templates não-sistema).
      if (new.body is distinct from old.body or new.title is distinct from old.title)
         and v_role is distinct from 'ADMIN'::public.account_role then
        raise exception 'SYSTEM_TEMPLATE_ADMIN_ONLY' using errcode = 'P0001';
      end if;
      -- D105: quem vê uma resposta de sistema (Key on tire nunca para Ascend, At Customs só com a chave
      -- com o passageiro) é regra do dono. Ninguém muda pelo app, nem o ADMIN.
      if new.context_rule is distinct from old.context_rule or new.applies_to is distinct from old.applies_to then
        raise exception 'SYSTEM_TEMPLATE_RULE_LOCKED' using errcode = 'P0001';
      end if;
    else
      new.is_system := false;
    end if;
    -- Ativar = aprovação do dono/ADMIN. MANAGER salva como DRAFT.
    if new.status = 'ACTIVE' and old.status <> 'ACTIVE' then
      if v_role is distinct from 'ADMIN'::public.account_role then
        raise exception 'ACTIVATE_ADMIN_ONLY' using errcode = 'P0001';
      end if;
      new.approved_at := now(); new.approved_by := auth.uid();
    end if;
    -- Texto mudou num template ativo → volta para DRAFT se quem mudou não é ADMIN.
    if new.body is distinct from old.body then
      new.version := old.version + 1;
      if new.status = 'ACTIVE' and v_role is distinct from 'ADMIN'::public.account_role then
        new.status := 'DRAFT';
      end if;
    end if;
    new.created_at := old.created_at; new.created_by := old.created_by;
  end if;

  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create or replace function public.airvalet_sms_templates_log_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.body is distinct from old.body or new.title is distinct from old.title
     or new.status is distinct from old.status then
    insert into public.airvalet_sms_template_versions (template_id, version, title, body, status, changed_by)
    values (new.id, new.version, new.title, new.body, new.status, auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists airvalet_sms_templates_guard_iu on public.airvalet_sms_templates;
create trigger airvalet_sms_templates_guard_iu
  before insert or update on public.airvalet_sms_templates
  for each row execute function public.airvalet_sms_templates_guard();

drop trigger if exists airvalet_sms_templates_guard_d on public.airvalet_sms_templates;
create trigger airvalet_sms_templates_guard_d
  before delete on public.airvalet_sms_templates
  for each row execute function public.airvalet_sms_templates_guard();

drop trigger if exists airvalet_sms_templates_versions_ai on public.airvalet_sms_templates;
create trigger airvalet_sms_templates_versions_ai
  after insert or update on public.airvalet_sms_templates
  for each row execute function public.airvalet_sms_templates_log_version();

-- ── 5. RLS ──
alter table public.airvalet_sms_templates          enable row level security;
alter table public.airvalet_sms_template_versions  enable row level security;

revoke all on public.airvalet_sms_templates, public.airvalet_sms_template_versions from anon, authenticated;
grant select, insert, update, delete on public.airvalet_sms_templates to authenticated;
grant select on public.airvalet_sms_template_versions to authenticated;
grant all on public.airvalet_sms_templates, public.airvalet_sms_template_versions to service_role;
revoke execute on function public.airvalet_sms_templates_guard() from public, anon, authenticated;
revoke execute on function public.airvalet_sms_templates_log_version() from public, anon, authenticated;

-- Leitura: equipe operacional. DRAFT/ARCHIVED só aparecem para quem edita.
drop policy if exists airvalet_sms_templates_select_ops on public.airvalet_sms_templates;
create policy airvalet_sms_templates_select_ops on public.airvalet_sms_templates
  for select to authenticated
  using (
    (status = 'ACTIVE' and public.current_user_role() = any (array['ADMIN','MANAGER','IPAD_OPS','IPHONE_OPS']::public.account_role[]))
    or public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[])
  );

drop policy if exists airvalet_sms_templates_insert_mgr on public.airvalet_sms_templates;
create policy airvalet_sms_templates_insert_mgr on public.airvalet_sms_templates
  for insert to authenticated
  with check (public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[]));

drop policy if exists airvalet_sms_templates_update_mgr on public.airvalet_sms_templates;
create policy airvalet_sms_templates_update_mgr on public.airvalet_sms_templates
  for update to authenticated
  using      (public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[]))
  with check (public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[]));

-- Apagar: só não-sistema (o trigger também bloqueia). Preferência na UI: "Arquivar".
drop policy if exists airvalet_sms_templates_delete_mgr on public.airvalet_sms_templates;
create policy airvalet_sms_templates_delete_mgr on public.airvalet_sms_templates
  for delete to authenticated
  using (not is_system and public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[]));

drop policy if exists airvalet_sms_template_versions_select_mgr on public.airvalet_sms_template_versions;
create policy airvalet_sms_template_versions_select_mgr on public.airvalet_sms_template_versions
  for select to authenticated
  using (public.current_user_role() = any (array['ADMIN','MANAGER']::public.account_role[]));

-- ── 6. Seed ──
-- 6a. SYSTEM = the 4 quick replies of today (index.html QR_BUILTIN), stored with the brand prefix the table
--     requires. The app strips it while SMS_PREFIX_ON is false, so the passenger gets today's exact words.
--     "Key on tire" stays a staff-chosen reply, never for Ascend returns (D105).
insert into public.airvalet_sms_templates
  (key, title, category, body, default_body, channel, applies_to, context_rule, status, is_system, sort_order)
values
  ('see_you_then', 'See you then!', 'GENERAL',
   'Farber Parking: No problem, see you then!',
   'Farber Parking: No problem, see you then!',
   'BOTH', array['MAKERS','ASCEND','OTHER'], 'ANY', 'ACTIVE', true, 10),
  ('noted_thanks', 'Noted, thanks!', 'GENERAL',
   'Farber Parking: Noted, thank you!',
   'Farber Parking: Noted, thank you!',
   'BOTH', array['MAKERS','ASCEND','OTHER'], 'ANY', 'ACTIVE', true, 20),
  ('key_on_tire', 'Key on tire', 'KEY',
   'Farber Parking: Welcome back! Your key is on the driver''s side tire. Have a safe drive!',
   'Farber Parking: Welcome back! Your key is on the driver''s side tire. Have a safe drive!',
   'BOTH', array['MAKERS','OTHER'], 'NOT_ASCEND_RETURN', 'ACTIVE', true, 30),
  ('customs_key_with_you', 'At Customs, key with you', 'KEY',
   'Farber Parking: Welcome back! Your car is waiting for you at U.S. Customs. You already have your key. Safe travels!',
   'Farber Parking: Welcome back! Your car is waiting for you at U.S. Customs. You already have your key. Safe travels!',
   'BOTH', array['MAKERS','ASCEND','OTHER'], 'KEY_WITH_GUEST', 'ACTIVE', true, 40)
on conflict (key) do nothing;

-- 6b. SUGGESTIONS (DRAFT = off, invisible to the team until an ADMIN turns them on). Same rows as
--     index.html TPL_SUGGESTED. No name; 1 segment with the longest values; "we are the valet, not the airline".
insert into public.airvalet_sms_templates
  (key, title, category, body, channel, applies_to, context_rule, status, sort_order)
values
  ('return_noted', 'Return noted', 'RETURN',
   'Farber Parking: Thanks! Your return is noted for {return_date}. Reply here if anything changes.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'IN_CUSTODY', 'DRAFT', 110),
  ('ask_landing_time', 'Ask landing time', 'RETURN',
   'Farber Parking: What time do you expect to land? We will have your car ready.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'IN_CUSTODY', 'DRAFT', 120),
  ('delay_ok', 'Delay OK', 'DELAY',
   'Farber Parking: No problem, thanks for letting us know. Your car will be ready when you land.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'IN_CUSTODY', 'DRAFT', 130),
  ('car_ready_place', 'Car will be ready', 'PICKUP',
   'Farber Parking: Yes, your {car} is with us and will be ready at {pickup_place} when you land.',
   'BOTH', array['MAKERS', 'ASCEND'], 'IN_CUSTODY', 'DRAFT', 140),
  ('on_our_way', 'On it', 'PICKUP',
   'Farber Parking: Thanks, we are on it. Your car will be ready at {pickup_place} in a few minutes.',
   'BOTH', array['MAKERS', 'ASCEND'], 'IN_CUSTODY', 'DRAFT', 150),
  ('airline_makers', 'Flights: Makers Air', 'AIRLINE',
   'Farber Parking: We are the valet team, not the airline. To change a Makers Air flight, please call (954) 771-0330.',
   'BOTH', array['MAKERS'], 'ANY', 'DRAFT', 160),
  ('airline_other', 'Flights: other', 'AIRLINE',
   'Farber Parking: We are the valet team, not the airline, so we cannot change flights. Please contact your airline.',
   'BOTH', array['ASCEND', 'OTHER'], 'ANY', 'DRAFT', 170),
  ('who_is_this', 'Who is this?', 'GENERAL',
   'Farber Parking: This is the valet team at FXE. Please reply with your ticket number so we can help you.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'ANY', 'DRAFT', 180),
  ('check_car', 'We will check', 'GENERAL',
   'Farber Parking: We will check your car and text you back shortly.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'IN_CUSTODY', 'DRAFT', 190),
  ('call_us', 'Call us', 'GENERAL',
   'Farber Parking: Please call us at {valet_phone} and we will help you right away.',
   'BOTH', array['MAKERS', 'ASCEND', 'OTHER'], 'ANY', 'DRAFT', 200)
on conflict (key) do nothing;

commit;
