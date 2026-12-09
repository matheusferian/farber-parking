# RUNBOOK: pass links are kept (owner 2026-12-09, "opção 1 no PASS")

Nothing here is applied or deployed. Each numbered item needs the owner's OK on its own, in this order:
1. SQL `20261177`; 2. the two Twilio functions; 3. the app (`index.html`, other session).
SQL first: with the new PASS code and the old SQL, each of up to 3 PASS replies would still rotate the guest's link.
With the new SQL and the old functions nothing breaks (1 PASS answer per text, no link revoked).

## What changes

| Piece | Before | After |
|---|---|---|
| `airvalet_pass_mint` | revokes every active link ('rotated'), then mints | mints, then keeps the new link + 2 others (opened first, then newest); the rest 'rotated' |
| `airvalet_pass_links_one_active` (unique, 1 active per passenger) | present | dropped; plain index `airvalet_pass_links_active_by_passenger` |
| `airvalet_pass_restore_after_failed_send` | revokes the unsent link, brings back the rotated one | same; unsent link 'send_failed'; brings back the link this mint pushed out |
| trigger `airvalet_pass_on_passenger_change`, DELIVERED → PENDING / NO DATE | `expires_at = null` on every active link | only on links still valid (an expired link stays expired) |
| view `airvalet_sms_pass_status` (Inbox "pass opened / seen") | one row per active link | ONE row per passenger: same 7 columns, aggregated, + `opened`, `link_count` |
| `passReply` (link-fallback.ts) | 1 answer per text (`passreply:<id>`) | up to 3 (`passreply:<id>`, `:2`, `:3`); the PASS is stored first by its MessageSid, so a Twilio retry answers nothing, unless the first attempt died before taking a slot (no PASS_REPLY 3 s after the PASS: the retry answers, once, read_at compare-and-set); a definitely failed send (not `send_unknown`) undoes the new link (restore); a 4th PASS or an error before a slot removes the stored PASS and its alert event, so the webhook records it unread for staff |

View columns now: `passenger_id`, `created_at` (newest link), `expires_at` (null while any link has none, else the
latest), `first_opened_at` (earliest), `last_opened_at` (latest), `open_count` (sum), `active` (any valid),
`opened` (any opened), `link_count` (active links). The app reads it by `passenger_id`: one row now, as before 20261177.

Unchanged: DELIVERED → `expires_at` now() + 7 days on every active link; ARCHIVED, phone change, staff revoke
(`airvalet_pass_revoke`) kill every active link; resolve / view find a link by token hash; rate limits (portal per
client/global, pass-share 2 min + 5 per guest per day).

Tests: `deno test --allow-env --allow-read supabase/functions/_shared/sms/` (103 passed) and
`sh tests/portal/pass_keep_links_1209/run.sh` (throwaway local Postgres with the production bodies: 71 checks).

## 0. Backups (before item 1)

- Repo: `BKP/2026-12-09 08-09-21/` and `BKP/2026-12-09 08-18-42/` (link-fallback.ts + test, migration, production mint / restore).
- Production bodies of mint, restore and the passenger trigger, and the 20261010 view, are in the rollback file.
- Table snapshot (a write: same OK as item 1, same session, just before):
  ```sql
  create table public.airvalet_pass_links_bkp_20261209 as table public.airvalet_pass_links;
  revoke all on public.airvalet_pass_links_bkp_20261209 from public, anon, authenticated;
  alter table public.airvalet_pass_links_bkp_20261209 enable row level security;
  ```

## 1. SQL (owner OK #1)

Pre-checks (read-only):
```sql
select p.proname, md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('airvalet_pass_mint', 'airvalet_pass_restore_after_failed_send', 'airvalet_pass_on_passenger_change');
-- 2026-12-09: mint 88f4d968a185440fc3c8616385d00716, restore 5098d6378cc375f034d9de5d8b3ac436,
-- trigger f21ceda86622b0d6cfad82b6e46543f5; any other value = drift, stop
select count(*) as active,
       (select max(c) from (select count(*) c from public.airvalet_pass_links where revoked_at is null group by passenger_id) x) as max_active
  from public.airvalet_pass_links where revoked_at is null;   -- 2026-12-09: 274 active, max 1
select pg_get_viewdef('public.airvalet_sms_pass_status'::regclass, true);   -- the 20261010 per-link view
```
Apply `migrations/20261177_airvalet_pass_keep_links.sql` (one transaction).

Post-checks (read-only):
```sql
select indexname from pg_indexes where tablename = 'airvalet_pass_links';   -- no one_active; active_by_passenger present
select proname, proacl from pg_proc where proname in ('airvalet_pass_mint', 'airvalet_pass_restore_after_failed_send');
-- {postgres=X/postgres,service_role=X/postgres} on both (unchanged)
select count(*) = count(distinct passenger_id) as one_row_each, count(*) from public.airvalet_sms_pass_status;   -- true, 274
```

## 2. Functions (owner OK #2): only link-fallback.ts, from a clean tree

This feature branch is behind `main` and also carries work that must NOT go out with this:
`templates.ts` (RETURN_CHECK), `scheduled-sms.ts`, `sms.test.ts`, migrations 20261175 / 20261176, the Pass files,
and `RETURN_CHECK_ASK_PASS` in `PASS_ASKING_KEYS` (needs 20261175).

Deploy branch, local only: `deploy/pass-keep-links-1209` (worktree `~/Dev/worktrees/airvalet-pass-keep-links-deploy`)
= `origin/main` + only:
- `supabase/functions/_shared/sms/link-fallback.ts` and `link-fallback.test.ts` (3 slots, MessageSid claim, restore),
  with `PASS_ASKING_KEYS` as on main (no `RETURN_CHECK_ASK_PASS`);
- `migrations/20261177_*`, `tests/portal/pass_keep_links_1209/`, this runbook.

Before deploying: in that worktree, `git log origin/main..HEAD` shows only that commit, `git diff origin/main --stat`
lists only those files, and `deno test --allow-env --allow-read supabase/functions/_shared/sms/` passes. If `main`
moved, rebase that branch on it first.
`link-fallback.ts` is bundled into `twilio-inbound` (PASS replies) and `twilio-status-callback` (no-link copies):
deploy both from that worktree, nothing else. `pass-share` changed only in a comment: no deploy.

## 3. App (owner OK #3, other session)

`index.html`: the texts that say an old link stops opening, and a way for staff to kill every link
(`airvalet_pass_revoke`), since a new link no longer kills a leaked one.

## Watch (24 h, read-only)

```sql
select max(c) from (select count(*) c from public.airvalet_pass_links where revoked_at is null group by passenger_id) x;  -- ≤ 3
select revoke_reason, count(*) from public.airvalet_pass_links where revoked_at > now() - interval '24 hours' group by 1;
select count(*), count(*) filter (where idempotency_key like 'passreply:%:%') as second_or_third,
       count(*) filter (where status = 'failed') as failed
  from public.airvalet_sms_messages where template_key = 'PASS_REPLY' and created_at > now() - interval '24 hours';
```
Function logs: `sms.pass_reply_retry` (Twilio retry absorbed), `sms.pass_reply_recover` (retry answered a PASS whose
first attempt died; rare), `sms.pass_reply_restore_failed` (should be 0).
Alerts: the staff banner reads unread messages (`airvalet_tv_alerts`), never the alert event itself, so a removed
PASS leaves no empty banner.

## Rollback

Order: app, then functions, then SQL.
- R1 (read-only, who is affected): passengers with more than one active link; the rollback keeps only the newest
  one for each, so the older links those guests hold stop working.
  ```sql
  select passenger_id, count(*) from public.airvalet_pass_links where revoked_at is null group by 1 having count(*) > 1;
  ```
- R2: redeploy `twilio-inbound` and `twilio-status-callback` from `origin/main` (1 PASS answer per text).
- R3: apply `migrations/20261177_airvalet_pass_keep_links_rollback.sql`: revokes all but the newest active link per
  passenger ('rotated'), restores the unique index, the 2026-12-09 mint / restore / passenger trigger and the
  20261010 per-link view.

## Still open

- The planned "1 h before the return" text: add its template key to `PASS_ASKING_KEYS` (TODO in link-fallback.ts)
  when it exists, with its own owner OK. `RETURN_CHECK_ASK_PASS` goes out with 20261175, not with this.
