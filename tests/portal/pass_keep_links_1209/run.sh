#!/bin/sh
# Tests for migrations/20261177_airvalet_pass_keep_links.sql (owner 2026-12-09, "opção 1 no PASS").
# Runs ONLY on a throwaway local Postgres (initdb in a temp dir, unix socket, no TCP); never touches Supabase.
#   sh tests/portal/pass_keep_links_1209/run.sh
# Needs initdb / pg_ctl / psql (Homebrew postgresql@17).
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
MIG=$(cd "$HERE/../../../migrations" && pwd)
TMP=$(mktemp -d)
export LC_ALL=${LC_ALL:-en_US.UTF-8}
PORT=55439
cleanup() { pg_ctl -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT
mkdir -p "$TMP/sock"
initdb -D "$TMP/data" -U postgres --auth=trust >/dev/null
pg_ctl -D "$TMP/data" -o "-k $TMP/sock -c listen_addresses='' -p $PORT" -l "$TMP/pg.log" start >/dev/null
sleep 1
ps() { psql -q -X -v ON_ERROR_STOP=1 -h "$TMP/sock" -p "$PORT" -U postgres -d postgres "$@"; }

ps -f "$HERE/schema.sql"
ps -f "$HERE/prod_functions_1209.sql"
ps -f "$HERE/helpers.sql"
ps -c "insert into public.passengers values (1,'PENDING','+15550001'),(2,'PENDING','+15550002'),(3,'PENDING','+15550003'),(4,'PENDING','+15550004');
       insert into public.airvalet_sms_enrollments (passenger_id) values (1),(2),(3),(4);"

echo '== baseline (production mint)'
ps -At <<'EOF'
select public.airvalet_pass_mint(1) as a \gset
select public.airvalet_pass_mint(1) as b \gset
select public.t_eq('BASELINE: 2nd mint kills the 1st', public.t_state(:'a'), 'expired');
EOF

echo '== migration 20261177'
ps -f "$MIG/20261177_airvalet_pass_keep_links.sql"
ps -f "$HERE/tests.sql" > "$TMP/tests.out" 2>&1 || { cat "$TMP/tests.out"; echo '== FAILED'; exit 1; }
grep -v '^$' "$TMP/tests.out"

echo '== concurrent mints: 4 sessions x 25 for one passenger'
for i in 1 2 3 4; do ( for j in $(seq 1 25); do ps -Atc "select public.airvalet_pass_mint(6)" >/dev/null; done ) & done
wait
ps -At <<'EOF'
select public.t_eq('C1 100 links minted', (select count(*)::int from public.airvalet_pass_links where passenger_id = 6), 100);
select public.t_eq('C1 exactly 3 active', public.t_active(6), 3);
select public.t_eq('C1 the active ones are the 3 newest',
  (select array_agg(id order by id) from (select id from public.airvalet_pass_links where passenger_id = 6 order by created_at desc, id desc limit 3) x),
  (select array_agg(id order by id) from public.airvalet_pass_links where passenger_id = 6 and revoked_at is null));
EOF

echo '== rollback, then the migration again (twice)'
ps -f "$MIG/20261177_airvalet_pass_keep_links_rollback.sql"
ps -At <<'EOF'
select public.t_eq('R1 at most 1 active per passenger', (select max(c)::int from (select count(*) c from public.airvalet_pass_links where revoked_at is null group by passenger_id) x), 1);
select public.t_eq('R1 one_active index back', (select count(*)::int from pg_indexes where indexname = 'airvalet_pass_links_one_active'), 1);
select public.airvalet_pass_mint(6) \g /dev/null
select public.t_eq('R1 old mint rotates again', public.t_active(6), 1);
select public.t_eq('R1 view back to the 20261010 columns', (select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'airvalet_sms_pass_status'),
  'passenger_id,created_at,expires_at,first_opened_at,last_opened_at,open_count,active');
EOF
ps -f "$MIG/20261177_airvalet_pass_keep_links.sql" 2>/dev/null
ps -f "$MIG/20261177_airvalet_pass_keep_links.sql" 2>/dev/null
ps -At <<'EOF'
select public.airvalet_pass_mint(6) \g /dev/null
select public.t_eq('R2 reapplied: the link in hand survives a new mint', public.t_active(6), 2);
EOF
echo '== all SQL checks passed'
