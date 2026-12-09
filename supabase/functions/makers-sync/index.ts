// makers-sync — the Makers robot (owner 2026-11-06). 3 PM (tomorrow) and 7 AM (today) by pg_cron, and on demand
// ("Update from Makers" in the app) it logs in to Makers Air Suite and READS:
//   • tomorrow's flights landing at FXE and their passengers → matched with the cars we hold
//     (early returns, guests with no flight, tail + FXE arrival time to fill, name typos);
//   • the return date Makers has for every Makers car we hold → dates that differ / no return booked;
//   • tomorrow's departures from FXE (times, passenger counts).
// READ-ONLY by owner rule: only the search reports (see _shared/makers/suite.ts); it never edits
// anything in Makers, and keeps no documents, birth dates or contact data. Staff confirm each change in
// the app, with ONE exception (owner 2026-11-12): when a guest moves to another flight that day, the car's
// arrival time (and tail) follow — only while they still show the old flight — logged as "Makers robot".
// Quick check of today's arrivals every 30 min, 6:30 AM–6 PM: flight changes pushed at once. The result is saved in
// airvalet_manifest_scans (usage.mode = 'makers_sync') and, on the scheduled runs, one push goes to
// the phones with the "Summaries" reminders on.
//
// Auth: X-Makers-Sync-Secret (pg_cron, constant-time) or a staff JWT with an ops role.
// Env: MAKERS_SUITE_USER / MAKERS_SUITE_PASSWORD (set by the owner), MAKERS_SYNC_SECRET,
//      VAPID (push), SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.
// If Makers refuses the login (password changed), the run says so and the push tells the owner; the
// scheduled runs then STOP trying (no account lock-out) until a staff member runs "Update from Makers".
// Security rules and what is kept: makers-sync/SECURITY.md.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { MakersSuite, MakersSuiteError } from '../_shared/makers/suite.ts';
import { type AscendOut, ascendOfRun, HeldCar, lookupNextLanding, lookupReturn, runLive, runSync, runWatch, SyncResult } from '../_shared/makers/sync.ts';
import { carUpdate, diffMoves, type Move, moveLine, normT, opCheckKey, opCheckLine, operatorChecks, seenOf, boardOf } from '../_shared/makers/moves.ts';
import { Feedback, type Match, parseDate } from '../_shared/manifest/match.ts';
import { notifyCategory } from '../_shared/notify/staff.ts';
import { changeLine, diffDepartures, KEY_VERSION, type DepChange, type DepFlight } from '../_shared/makers/changes.ts';
import { readVapid } from '../_shared/notify/runtime.ts';
import { nextWeek, weekPeaks, weekText } from '../_shared/makers/week.ts';
import { forecastDays } from '../_shared/makers/forecast.ts';

const ALLOWED_ORIGINS = ['https://airvalet.farberos.com', 'https://matheusferian.github.io'];
const OPS = ['ADMIN', 'MANAGER', 'IPAD_OPS', 'IPHONE_OPS'];
const ROBOT_OWNERS = ['matheusferian@airvalet.local'];   // the only login that may run this robot by hand

function cors(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, prefer',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}
function timingSafeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Business day in Fort Lauderdale.
function etDay(offset = 0): string {
  const d = new Date(Date.now() + offset * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const dayLabel = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', timeZone: 'UTC' });

export function summaryText(r: SyncResult): string {
  const pax = (l: { pax: number }[]) => l.reduce((a, f) => a + f.pax, 0);
  const parts = [`In: ${r.inbound.length} flights (${pax(r.inbound)} pax)`, `Out: ${r.outbound.length} flights (${pax(r.outbound)} pax)`];
  const ours = r.match.matches.filter((m) => m.kind !== 'surname_only' && m.state !== 'delivered').length;
  const early = r.match.matches.filter((m) => m.kind !== 'surname_only' && (m.state === 'early' || m.state === 'late' || m.state === 'no_date')).length;
  const todo = [early && `${early} on a different day`, r.match.missing.length && `${r.match.missing.length} with no flight`,
    r.date_diffs.length && `${r.date_diffs.length} return date changed`].filter(Boolean);
  return `${parts.join(' · ')}. Ours: ${ours}.` + (todo.length ? ` Check: ${todo.join(', ')}.` : ' Nothing to check.');
}

// Owner 2026-11-19 (step 7, written OK: "Sim, autorizo"): at check-in, staff logins (ops roles) may ask the robot
// for the return of the ONE guest being checked in. One read-only search (lookupReturn), same lock as every
// robot run (never logs in together with the schedule), never retries a refused login, and stops when the
// robot is stopped. Nothing personal is kept: the log row has no name and no date and is deleted the next day.
// deno-lint-ignore no-explicit-any
async function returnLookup(admin: any, json: (s: number, b: unknown) => Response, role: string, userId: string, rawName: unknown, rawOut?: unknown): Promise<Response> {
  if (!OPS.includes(role)) return json(403, { ok: false, error: { code: 'FORBIDDEN' } });
  const name = String(rawName || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z' -]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 60 || !name.includes(' ')) return json(400, { ok: false, error: { code: 'BAD_NAME' } });
  const user = Deno.env.get('MAKERS_SUITE_USER'), pass = Deno.env.get('MAKERS_SUITE_PASSWORD');
  if (!user || !pass) return json(200, { ok: false, error: { code: 'NOT_CONFIGURED' } });
  const today = etDay(0);
  const { data: last } = await admin.from('airvalet_manifest_scans').select('result,usage').eq('usage->>mode', 'makers_sync')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const stopCode = last && last.usage?.ok === false ? String(last.result?.error || '') : '';
  if (['LOGIN_FAILED', 'LAYOUT', 'BLOCKED'].includes(stopCode)) return json(200, { ok: false, error: { code: 'STOPPED' } });
  const { count } = await admin.from('airvalet_manifest_scans').select('id', { count: 'exact', head: true })
    .eq('usage->>mode', 'makers_return_lookup').gte('created_at', new Date(Date.now() - 3600_000).toISOString());
  if ((count || 0) >= 40) return json(200, { ok: false, error: { code: 'TOO_MANY' } });
  const { data: locked } = await admin.rpc('airvalet_robot_lock', { p_name: 'makers-sync', p_secs: 60 });
  if (locked !== true) return json(200, { ok: false, error: { code: 'BUSY' } });
  const unlock = () => admin.rpc('airvalet_robot_unlock', { p_name: 'makers-sync' });
  try {
    const suite = new MakersSuite();
    await suite.login(user, pass);
    const outDate = typeof rawOut === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawOut) ? rawOut : undefined;
    const result = await lookupReturn(suite, name, today, outDate);
    await unlock();
    await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { state: result.state }, usage: { mode: 'makers_return_lookup', ok: true } });
    await admin.from('airvalet_manifest_scans').delete().eq('usage->>mode', 'makers_return_lookup').lt('service_date', today);
    return json(200, { ok: true, result });
  } catch (e) {
    const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
    console.log(JSON.stringify({ event: 'makers_return_lookup.error', code }));
    if (code === 'LOGIN_FAILED' || code === 'LAYOUT' || code === 'BLOCKED') {
      // Same stop as a robot run: the schedule stops trying (no lock-out) and the owner is told.
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { error: code }, usage: { mode: 'makers_sync', ok: false, via: 'return_lookup' } });
      const vapid = readVapid((k) => Deno.env.get(k));
      await notifyCategory({ db: admin, vapid, log: (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data })) }, 'DAILY', {
        title: code === 'LOGIN_FAILED' ? 'Makers robot could not read the flights' : 'Makers robot STOPPED — Makers page changed',
        body: code === 'LOGIN_FAILED' ? 'Makers Air Suite did not accept the login. Did the password change? Tell Matheus. The robot stopped trying.'
          : 'Nothing was changed in Makers. The robot stopped and will not run again until it is fixed. Tell Matheus.',
        url: '/?mf=1', tag: 'makers-sync-error' });
    }
    await unlock();
    return json(200, { ok: false, error: { code: code === 'LOGIN_FAILED' || code === 'LAYOUT' || code === 'BLOCKED' ? 'STOPPED' : 'READ_FAILED' } });
  }
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('origin')), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json(405, { ok: false, error: { code: 'METHOD' } });

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const isCron = timingSafeEqual(req.headers.get('X-Makers-Sync-Secret') ?? '', Deno.env.get('MAKERS_SYNC_SECRET') ?? '');
  let userId: string | null = null;
  if (!isCron) {
    const authHeader = req.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) return json(401, { ok: false, error: { code: 'UNAUTHENTICATED' } });
    const caller = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
    const [{ data: u }, { data: role, error: roleErr }] = await Promise.all([caller.auth.getUser(), caller.rpc('current_user_role')]);
    if (roleErr || !u?.user) return json(401, { ok: false, error: { code: 'UNAUTHENTICATED' } });
    let lk: Record<string, unknown> = {};
    try { lk = await req.clone().json(); } catch { lk = {}; }
    if (lk.lookup === 'return') return await returnLookup(admin, json, String(role), u.user.id, lk.name, lk.out_date);
    // Owner 2026-11-06: "não deixe qualquer um acessar o robô — somente eu". Only the owner's own login
    // (ADMIN) can run it by hand; everyone else gets FORBIDDEN. The schedule uses the robot secret.
    if (String(role) !== 'ADMIN' || !ROBOT_OWNERS.includes(String(u.user.email || '').toLowerCase())) return json(403, { ok: false, error: { code: 'FORBIDDEN' } });
    userId = u.user.id;
    // One manual run at a time per minute: Makers is not ours to hammer.
    const { count } = await admin.from('airvalet_manifest_scans').select('id', { count: 'exact', head: true })
      .eq('usage->>mode', 'makers_sync').gte('created_at', new Date(Date.now() - 60_000).toISOString());
    if ((count || 0) > 0) return json(200, { ok: false, error: { code: 'TOO_SOON' } });
  }

  // Owner schedule: 3 PM Fort Lauderdale → check TOMORROW; 6 AM → re-check TODAY (owner 2026-11-06: the
  // Makers office is open by 6 AM, last changes are in). pg_cron (UTC) fires at 10/11 and 19/20 UTC; only
  // the run that is 6 AM or 3 PM in America/New_York (EDT or EST) works.
  // Owner 2026-11-06: also 11 AM (today), 7 PM and 11 PM (tomorrow) to catch changes sooner; those only push
  // when something changed (the daily summary stays at 6 AM / 3 PM).
  let target = etDay(1), summaryRun = !isCron, noShowRun = false;
  let cronBody: Record<string, unknown> = {};
  if (isCron) { try { cronBody = await req.clone().json(); } catch { cronBody = {}; } }
  // Owner 2026-11-08 (staff schedule): every Monday 8 AM Fort Lauderdale, next week's days with 2+ flights at
  // 6:45 AM or 12:45 PM. cron body {"week":"next"} (fires 12 and 13 UTC; only the 8 AM ET run works) or
  // {"week":"next","force":true} for an on-demand run.
  let weekRun = false, forecastRun = false, watchRun = false, liveRun = false;
  // Owner 2026-11-08: demand forecast every morning, 5 AM Fort Lauderdale (cron 'makers-forecast' fires 9 and 10 UTC),
  // or {"forecast":true,"force":true} on demand.
  // Owner 2026-11-12 (flight changes): quick check of TODAY's arrivals every 30 minutes, 6:30 AM to 6 PM Fort
  // Lauderdale (cron 'makers-watch' every :00 and :30 UTC).
  // Owner 2026-12-05 ("tudo em tempo real na TV… delay de 5 minutos"): live reading of TODAY and TOMORROW every
  // 5 minutes, 5 AM to 9 PM Fort Lauderdale (cron 'makers-live' every 5 min). It replaces the 30-min quick check.
  // The slots of the other runs are skipped (one run at a time): 5 AM forecast, 6 AM / 11 AM / 3 PM / 4:30 PM /
  // 7 PM full runs, Monday 8 AM weekly peaks.
  if (isCron && cronBody.live === true) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    const now = (+p.hour % 24) * 60 + +p.minute;
    const busy = [5 * 60, 6 * 60, 11 * 60, 15 * 60, 16 * 60 + 30, 19 * 60, ...(p.weekday === 'Mon' ? [8 * 60] : [])];
    if (cronBody.force !== true && (now < 5 * 60 || now > 21 * 60 || busy.some((b) => now >= b && now < b + 5))) return json(200, { ok: true, skipped: 'live: 5 AM–9 PM Fort Lauderdale, every 5 min' });
    liveRun = true; target = etDay(0);
  } else if (isCron && cronBody.watch === true) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    const h = +p.hour % 24, half = +p.minute >= 25 && +p.minute < 55 ? 30 : 0, hh = +p.minute >= 55 ? h + 1 : h;
    const slot = hh * 60 + half;
    // Slots of the other robot runs (one run at a time: the quick check must never take their turn):
    // 6 AM / 11 AM / 4:30 PM today, 3 PM tomorrow, Monday 8 AM weekly peaks.
    const full = [6 * 60, 11 * 60, 15 * 60, 16 * 60 + 30, ...(p.weekday === 'Mon' ? [8 * 60] : [])];
    if (cronBody.force !== true && (slot < 6 * 60 + 30 || slot > 18 * 60 || full.includes(slot))) return json(200, { ok: true, skipped: 'watch: 6:30 AM–6 PM Fort Lauderdale, every 30 min' });
    watchRun = true; target = etDay(0);
  } else if (isCron && cronBody.forecast === true) {
    const h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date());
    if (cronBody.force !== true && h !== 5) return json(200, { ok: true, skipped: 'forecast: 5 AM Fort Lauderdale only' });
    forecastRun = true;
  } else if (isCron && cronBody.week === 'next') {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    if (cronBody.force !== true && !(p.weekday === 'Mon' && +p.hour === 8)) return json(200, { ok: true, skipped: 'weekly peaks: Monday 8 AM Fort Lauderdale only' });
    weekRun = true;
  } else if (isCron && (cronBody.day === 'today' || cronBody.day === 'tomorrow')) {
    // An on-demand run with the robot secret (owner 2026-11-06: tomorrow's names now): that day, no summary push.
    target = cronBody.day === 'today' ? etDay(0) : etDay(1);
  } else if (isCron) {
    const h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date());
    // 4:30 PM (cron 'makers-sync-1630'): today again, before the last flights leave the islands — no-show check.
    if (h === 6 || h === 11 || h === 16) { target = etDay(0); noShowRun = h === 16; }
    else if (h !== 15 && h !== 19 && h !== 23) return json(200, { ok: true, skipped: 'not 6 AM, 11 AM, 3 PM, 4:30 PM, 7 PM or 11 PM in Fort Lauderdale' });
    summaryRun = h === 6 || h === 15;
  } else {
    let body: Record<string, unknown> = {};
    try { body = await req.json(); } catch { body = {}; }
    if (body.day === 'today') target = etDay(0);
  }
  const user = Deno.env.get('MAKERS_SUITE_USER'), pass = Deno.env.get('MAKERS_SUITE_PASSWORD');
  if (!user || !pass) return json(200, { ok: false, error: { code: 'NOT_CONFIGURED' } });
  // An on-demand run with the robot secret follows the same once-a-minute rule as the app button.
  if (isCron && cronBody.day) {
    const { count } = await admin.from('airvalet_manifest_scans').select('id', { count: 'exact', head: true })
      .eq('usage->>mode', 'makers_sync').gte('created_at', new Date(Date.now() - 60_000).toISOString());
    if ((count || 0) > 0) return json(200, { ok: false, error: { code: 'TOO_SOON' } });
  }
  // Last reading refused the login (password changed?): the schedule stops trying so the Makers account is
  // never locked by repeated failures. A staff "Update from Makers" tries again (after the owner fixes it).
  if (isCron) {
    const { data: last } = await admin.from('airvalet_manifest_scans').select('result,usage').eq('usage->>mode', 'makers_sync')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const stopCode = last && last.usage?.ok === false ? String(last.result?.error || '') : '';
    if (['LOGIN_FAILED', 'LAYOUT', 'BLOCKED'].includes(stopCode)) return json(200, { ok: false, error: { code: 'STOPPED_' + stopCode } });
  }
  // One run at a time (cron, app button and on-demand), even when two start together.
  const { data: locked } = await admin.rpc('airvalet_robot_lock', { p_name: 'makers-sync', p_secs: 150 });
  if (locked !== true) return json(200, { ok: false, error: { code: 'BUSY' } });
  const unlock = () => admin.rpc('airvalet_robot_unlock', { p_name: 'makers-sync' });
  const date = target, today = etDay(0);
  const vapid = readVapid((k) => Deno.env.get(k));
  const deps = { db: admin, vapid, log: (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data })) };
  const t0 = Date.now();

  if (forecastRun) {
    try {
      const suite = new MakersSuite();
      await suite.login(user, pass);
      const days = await forecastDays(suite, today, 200, 28);
      const readAt = new Date().toISOString();
      const { error: e1 } = await admin.from('airvalet_makers_forecast').upsert(days.map((d) => ({ ...d, read_at: readAt })), { onConflict: 'day' });
      const { error: e2 } = await admin.from('airvalet_makers_forecast_history').upsert(days.map((d) => ({ read_date: today, ...d })), { onConflict: 'read_date,day' });
      await admin.from('airvalet_makers_forecast').delete().lt('day', today);
      await unlock();
      if (e1 || e2) return json(500, { ok: false, error: { code: 'SAVE_FAILED' } });
      return json(200, { ok: true, forecast_days: days.length, departures: days.reduce((a, d) => a + d.departures, 0), secs: Math.round((Date.now() - t0) / 1000) });
    } catch (e) {
      const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
      console.log(JSON.stringify({ event: 'makers_forecast.error', code, msg: (e as Error).message }));
      if (code === 'LAYOUT' || code === 'BLOCKED' || code === 'LOGIN_FAILED') {
        await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { error: code }, usage: { mode: 'makers_sync', ok: false, cron: true } });
        await notifyCategory(deps, 'DAILY', { title: code === 'LOGIN_FAILED' ? 'Makers robot could not log in' : 'Makers robot STOPPED — Makers page changed',
          body: 'Nothing was changed in Makers. The demand forecast was not updated. Tell Matheus.', url: '/?mf=1', tag: 'makers-sync-error' });
      }
      await unlock();
      return json(200, { ok: false, error: { code } });
    }
  }

  if (weekRun) {
    const dates = nextWeek(today);
    try {
      const suite = new MakersSuite();
      await suite.login(user, pass);
      const days = await weekPeaks(suite, dates);
      const peak = days.filter((d) => d.am.length || d.noon.length);
      const lab = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: dates[0], result: { week: dates, days },
        usage: { mode: 'makers_week', ok: true, cron: true, secs: Math.round((Date.now() - t0) / 1000) } });
      await notifyCategory(deps, 'DAILY', { title: `Next week ${lab(dates[0])}–${lab(dates[6])} · double 6:45 / 12:45`, body: weekText(days), url: '/?mf=1', tag: `makers-week-${dates[0]}` });
      await unlock();
      return json(200, { ok: true, week: [dates[0], dates[6]], peak_days: peak.length, days });
    } catch (e) {
      const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
      console.log(JSON.stringify({ event: 'makers_week.error', code, msg: (e as Error).message }));
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: dates[0], result: { error: code }, usage: { mode: 'makers_sync', ok: false, cron: true } });
      const pageChanged = code === 'LAYOUT' || code === 'BLOCKED';
      await notifyCategory(deps, 'DAILY', { title: pageChanged ? 'Makers robot STOPPED — Makers page changed' : 'Makers robot could not read next week',
        body: pageChanged ? 'Nothing was changed in Makers. The robot stopped and will not run again until it is fixed. Tell Matheus.' : 'Check next week\'s 6:45 / 12:45 flights by hand.', url: '/?mf=1', tag: 'makers-sync-error' });
      await unlock();
      return json(200, { ok: false, error: { code } });
    }
  }

  // ── Flight changes (owner 2026-11-12) ────────────────────────────────────────────────────────────────
  // The previous reading of the same day, full or quick: its matches are the baseline.
  const prevMatches = async (day: string) => {
    const { data } = await admin.from('airvalet_manifest_scans').select('created_at,result')
      .eq('service_date', day).in('usage->>mode', ['makers_sync', 'makers_watch', 'makers_live']).eq('usage->>ok', 'true')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    return data && Array.isArray(data.result?.matches) ? data.result.matches as Record<string, unknown>[] : null;
  };
  const etStamp = () => new Date().toLocaleString('en-US', { timeZone: 'America/New_York' });
  // The car's arrival time (and tail) follow the new flight only when they still show the old one.
  const applyMoves = async (moves: Move[], pool: (HeldCar & { loc?: string | null })[]) => {
    let n = 0;
    for (const x of moves) {
      const car = pool.find((c) => c.id === x.passenger_id); if (!car) continue;
      const upd = carUpdate(x, car); if (!upd) continue;
      const { data: row, error } = await admin.from('passengers').update(upd).eq('id', car.id).eq('departure_time', car.departure_time || '').in('status', ['PENDING', 'NO DATE']).select('id').maybeSingle();
      if (error || !row) continue;
      n++; (x as Move & { car_updated?: boolean }).car_updated = true;
      const logs = Object.entries(upd).map(([field, v]) => ({
        ts: etStamp(), action: 'FLIGHT_NOTE', passenger: car.name, ticket: String(car.ticket || ''), location: car.loc || '',
        detail: x.what === 'swap' ? `Makers robot: plane changed on flight ${x.flight} ${x.time} (${x.was_registration} → ${x.registration}). Return flight set to ${v}`
          : `Makers robot: flight changed ${x.was_flight} ${x.was_time} → ${x.flight} ${x.time}. ${field === 'departure_time' ? 'Departure time' : 'Return flight'} set to ${v}`,
        passenger_id: car.id, changed_by: 'Makers robot', field_name: field,
        old_value: field === 'departure_time' ? (car.departure_time || '') : (car.return_flight || ''), new_value: v,
      }));
      await admin.from('activity_log').insert(logs);
    }
    return n;
  };
  // Owner 2026-12-05 ("se algum passageiro que tiver carro cancelar ou mudar o voo, eu preciso que isso seja
  // rastreado"): every flight change of a guest with a car here goes to the car's history (activity_log), also
  // when the car itself was not changed (no longer on a flight, now on one, unsure, or a value staff typed).
  const logMoves = async (moves: Move[], pool: (HeldCar & { loc?: string | null })[], day: string) => {
    const rows = moves.filter((x) => !(x as Move & { car_updated?: boolean }).car_updated).map((x) => {
      const car = pool.find((c) => c.id === x.passenger_id);
      const was = x.was_flight ? `${x.was_flight} ${x.was_time || ''}`.trim() : '';
      const now = x.what === 'off' ? 'none' : x.flight ? `${x.flight} ${x.time || ''}`.trim() : '';
      return { ts: etStamp(), action: 'FLIGHT_NOTE', passenger: car?.name || x.system_name, ticket: String(car?.ticket || x.ticket || ''), location: car?.loc || '',
        detail: `Makers robot (${day === today ? 'today' : day}): ${moveLine(x)}`, passenger_id: x.passenger_id, changed_by: 'Makers robot',
        field_name: 'makers_flight', old_value: was, new_value: now };
    });
    if (rows.length) await admin.from('activity_log').insert(rows);
  };
  // Owner 2026-12-08 ("mudou o voo mas nao falou pra quando"): a guest no longer on their flight gets one
  // read-only search for their next flight landing at FXE (at most 6 per run). Never breaks a run.
  // deno-lint-ignore no-explicit-any
  const findNext = async (suite: any, moves: Move[]) => {
    let n = 0;
    for (const x of moves) {
      if (x.what !== 'off' || !x.system_name || n >= 6) continue;
      n++;
      try { const r = await lookupNextLanding(suite, x.system_name, today); if (r !== undefined) x.next = r; }
      catch (e) { console.log(JSON.stringify({ event: 'next_landing.error', code: e instanceof MakersSuiteError ? e.code : (e as Error)?.name })); }
    }
  };
  const pushMoves = async (moves: Move[], day: string) => {
    if (!moves.length) return;
    const lines = moves.map((x) => moveLine(x) + ((x as Move & { car_updated?: boolean }).car_updated ? (x.what === 'swap' ? ' Car tail updated — reprint the key tag.' : ' Car time updated.') : ''));
    await notifyCategory(deps, 'DAILY', { title: `Flight changed · ${day === today ? 'today' : 'tomorrow'}`,
      body: lines.slice(0, 4).join('\n') + (lines.length > 4 ? `\n+${lines.length - 4} more` : ''), url: '/?mf=1', tag: `makers-moves-${day}-${Date.now()}` });
  };

  // Owner 2026-12-05 ("Toda vez que for voar de Ascend e voltar de Makers, ou o contrário"): a guest whose flight
  // back is the other operator than the car's "Returning with" goes to the car's history and one alert, once per
  // guest and flight (3 days). Nothing on the car is changed: staff decide. Never breaks a run.
  const alertOpChecks = async (ms: Match[], pool: (HeldCar & { loc?: string | null })[], day: string) => {
    try {
      const checks = operatorChecks(ms).filter((x) => pool.some((c) => c.id === x.passenger_id && String(c.return_operator || '').toUpperCase() === x.record));
      if (!checks.length) return 0;
      const { data: done } = await admin.from('activity_log').select('passenger_id,new_value').eq('field_name', 'operator_check')
        .in('passenger_id', checks.map((x) => x.passenger_id)).gt('created_at', new Date(Date.now() - 3 * 864e5).toISOString());
      const seen = new Set((done || []).map((d) => `${d.passenger_id}|${d.new_value}`));
      const fresh = checks.filter((x) => !seen.has(`${x.passenger_id}|${opCheckKey(x)}`));
      if (!fresh.length) return 0;
      const { error } = await admin.from('activity_log').insert(fresh.map((x) => {
        const car = pool.find((c) => c.id === x.passenger_id);
        return { ts: etStamp(), action: 'FLIGHT_NOTE', passenger: car?.name || x.system_name, ticket: String(car?.ticket || x.ticket || ''), location: car?.loc || '',
          detail: `Makers robot (${day === today ? 'today' : day}): ${opCheckLine(x)}`, passenger_id: x.passenger_id, changed_by: 'Makers robot',
          field_name: 'operator_check', old_value: x.record, new_value: opCheckKey(x) };
      }));
      if (error) { console.log(JSON.stringify({ event: 'opcheck.log_error', code: error.code })); return 0; }
      const lines = fresh.map(opCheckLine);
      await notifyCategory(deps, 'DAILY', { title: `Check Returning with · ${day === today ? 'today' : 'tomorrow'}`,
        body: lines.slice(0, 4).join('\n') + (lines.length > 4 ? `\n+${lines.length - 4} more` : ''), url: '/?mf=1', tag: `makers-opcheck-${day}-${Date.now()}` });
      return fresh.length;
    } catch (e) { console.log(JSON.stringify({ event: 'opcheck.error', msg: (e as Error)?.name })); return 0; }
  };

  // Ascend departures for the reminders (owner 2026-11-25). Never breaks a run.
  const saveAscend = async (day: string, list: AscendOut[]) => {
    try {
      const { error } = await admin.rpc('airvalet_ascend_sync', { p_date: day, p_flights: list });
      if (error) console.log(JSON.stringify({ event: 'ascend_sync.error', code: error.code }));
    } catch (e) { console.log(JSON.stringify({ event: 'ascend_sync.error', msg: (e as Error)?.name })); }
  };

  // Check-in name list (v2-C 2026-12-09): replaced in ONE step by the server (airvalet_makers_names_put), from the
  // full run AND every 5-minute live reading, so a booking made this morning shows up within minutes. An empty
  // reading never wipes the list (a bad read is not "nobody flies"). Before the migration 20261172 is applied
  // the old delete + insert runs. Never in the scan result or in a response. Never fails the robot.
  const saveNames = async (day: string, names: SyncResult['names'], allowEmpty: boolean): Promise<number> => {
    try {
      const rows = names.map((n) => ({ name: n.name, flight: n.flight, dep_time: n.time, dest: n.dest, tail: n.tail, hide_time: n.hide_time }));
      const { data, error } = await admin.rpc('airvalet_makers_names_put', { p_day: day, p_rows: rows, p_allow_empty: allowEmpty });
      if (!error) return typeof data === 'number' ? Math.max(data, 0) : 0;
      if (error.code !== 'PGRST202' && error.code !== '42883') { console.log(JSON.stringify({ event: 'makers_names.error', code: error.code })); return 0; }
      if (!names.length && !allowEmpty) return 0;
      await admin.from('airvalet_makers_names').delete().lt('service_date', etDay(0));
      await admin.from('airvalet_makers_names').delete().eq('service_date', day);
      if (!names.length) return 0;
      const { error: iErr } = await admin.from('airvalet_makers_names').insert(names.map((n) => ({ service_date: day, name: n.name, flight: n.flight, dep_time: n.time, dest: n.dest })));
      return iErr ? 0 : names.length;
    } catch { return 0; }
  };

  if (liveRun) {
    const days = [etDay(0), etDay(1)];
    const out: Record<string, unknown>[] = [];
    try {
      const [{ data: cars, error: cErr }, { data: fb, error: fErr }] = await Promise.all([
        admin.from('passengers').select('id,ticket,name,ret,status,deldate,return_flight,departure_time,return_operator,ts,archived_at,loc').in('status', ['PENDING', 'NO DATE']).limit(2000),
        admin.from('airvalet_manifest_feedback').select('manifest_name,system_name,verdict').limit(5000),
      ]);
      if (cErr || fErr) throw new Error('LOOKUP_FAILED');
      const pool = (cars || []).filter((c) => !c.archived_at).map((c) => ({ ...c, checkin: parseDate(String(c.ts || '').split(',')[0]) }));
      const held = new Set(pool.map((c) => c.id));
      const suite = new MakersSuite();
      await suite.login(user, pass);
      for (const day of days) {
        const prev = await prevMatches(day);
        // Departures: what changed since the previous reading of this day (live or full), anonymous keys only.
        const { data: prevRow } = await admin.from('airvalet_manifest_scans').select('created_at,result')
          .eq('service_date', day).in('usage->>mode', ['makers_sync', 'makers_live']).eq('usage->>ok', 'true')
          .order('created_at', { ascending: false }).limit(1).maybeSingle();
        const r = await runLive(suite, { date: day, pool, feedback: (fb || []) as Feedback[], keySecret: Deno.env.get('MAKERS_SYNC_SECRET') || undefined });
        const moves = prev ? diffMoves(prev, r.match.matches, held) : [];
        await findNext(suite, moves);
        if (moves.length) { await applyMoves(moves, pool); await logMoves(moves, pool, day); }
        let changes: { since: string; items: DepChange[]; lines: string[] } | null = null;
        const prevOut = prevRow?.result?.kv === KEY_VERSION ? prevRow?.result?.outbound as DepFlight[] | undefined : undefined;
        if (prevRow && Array.isArray(prevOut)) {
          const items = diffDepartures(prevOut, r.outbound as DepFlight[]);
          changes = { since: prevRow.created_at, items, lines: items.map(changeLine) };
        }
        await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: day,
          result: { kv: KEY_VERSION, date: day, inbound: r.inbound, outbound: r.outbound, changes, moves, matches: seenOf(r.match.matches), board: boardOf(r.match.matches), warnings: r.warnings },
          usage: { mode: 'makers_live', ok: true, cron: isCron, secs: Math.round((Date.now() - t0) / 1000) } });
        await pushMoves(moves, day);
        await alertOpChecks(r.match.matches, pool, day);
        await saveAscend(day, r.ascend);
        const names = await saveNames(day, r.names, false);
        out.push({ date: day, inbound: r.inbound.length, outbound: r.outbound.length, matches: r.match.matches.length, moves: moves.length, changes: changes ? changes.items.length : 0, names });
      }
      // Live readings are kept 2 days (the TV only needs today and tomorrow).
      await admin.from('airvalet_manifest_scans').delete().eq('usage->>mode', 'makers_live').lt('created_at', new Date(Date.now() - 2 * 864e5).toISOString());
      await unlock();
      return json(200, { ok: true, live: true, days: out, secs: Math.round((Date.now() - t0) / 1000) });
    } catch (e) {
      const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
      console.log(JSON.stringify({ event: 'makers_live.error', code, msg: (e as Error).message }));
      const stop = code === 'LAYOUT' || code === 'BLOCKED' || code === 'LOGIN_FAILED';
      // Same as the quick check: a refused login or a changed page stops every robot run; anything else is only
      // logged and the next live reading tries again in 5 minutes.
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { error: code },
        usage: { mode: stop ? 'makers_sync' : 'makers_live', ok: false, cron: isCron } });
      if (stop) await notifyCategory(deps, 'DAILY', {
        title: code === 'LOGIN_FAILED' ? 'Makers robot could not read the flights' : 'Makers robot STOPPED — Makers page changed',
        body: code === 'LOGIN_FAILED' ? 'Makers Air Suite did not accept the login. Did the password change? Tell Matheus. The robot stopped trying.'
          : 'Nothing was changed in Makers. The robot stopped and will not run again until it is fixed. Tell Matheus.',
        url: '/?mf=1', tag: 'makers-sync-error' });
      await unlock();
      return json(200, { ok: false, error: { code }, days: out });
    }
  }

  if (watchRun) {
    try {
      const [{ data: cars, error: cErr }, { data: fb, error: fErr }] = await Promise.all([
        admin.from('passengers').select('id,ticket,name,ret,status,deldate,return_flight,departure_time,return_operator,ts,archived_at,loc').in('status', ['PENDING', 'NO DATE']).limit(2000),
        admin.from('airvalet_manifest_feedback').select('manifest_name,system_name,verdict').limit(5000),
      ]);
      if (cErr || fErr) throw new Error('LOOKUP_FAILED');
      const pool = (cars || []).filter((c) => !c.archived_at).map((c) => ({ ...c, checkin: parseDate(String(c.ts || '').split(',')[0]) }));
      const prev = await prevMatches(today);
      const suite = new MakersSuite();
      await suite.login(user, pass);
      const w = await runWatch(suite, { date: today, pool, feedback: (fb || []) as Feedback[] });
      const moves = prev ? diffMoves(prev, w.match.matches, new Set(pool.map((c) => c.id))) : [];
      await findNext(suite, moves);
      const updated = moves.length ? await applyMoves(moves, pool) : 0;
      if (moves.length) await logMoves(moves, pool, today);
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { kv: KEY_VERSION, date: today, matches: seenOf(w.match.matches), moves, inbound: w.inbound, board: boardOf(w.match.matches) },
        usage: { mode: 'makers_watch', ok: true, cron: isCron, secs: Math.round((Date.now() - t0) / 1000) } });
      await admin.from('airvalet_manifest_scans').delete().eq('usage->>mode', 'makers_watch').lt('created_at', new Date(Date.now() - 3 * 864e5).toISOString());
      await pushMoves(moves, today);
      await alertOpChecks(w.match.matches, pool, today);
      await saveAscend(today, w.ascend);
      await unlock();
      return json(200, { ok: true, watch: true, date: today, matches: w.match.matches.length, moves: moves.length, cars_updated: updated });
    } catch (e) {
      const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
      console.log(JSON.stringify({ event: 'makers_watch.error', code, msg: (e as Error).message }));
      const stop = code === 'LAYOUT' || code === 'BLOCKED' || code === 'LOGIN_FAILED';
      // A refused login or a changed page stops every robot run (same row the full runs use); anything else
      // is only logged — the next quick check tries again in 30 minutes.
      await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: today, result: { error: code },
        usage: { mode: stop ? 'makers_sync' : 'makers_watch', ok: false, cron: isCron } });
      if (stop) await notifyCategory(deps, 'DAILY', {
        title: code === 'LOGIN_FAILED' ? 'Makers robot could not read the flights' : 'Makers robot STOPPED — Makers page changed',
        body: code === 'LOGIN_FAILED' ? 'Makers Air Suite did not accept the login. Did the password change? Tell Matheus. The robot stopped trying.'
          : 'Nothing was changed in Makers. The robot stopped and will not run again until it is fixed. Tell Matheus.',
        url: '/?mf=1', tag: 'makers-sync-error' });
      await unlock();
      return json(200, { ok: false, error: { code } });
    }
  }

  let result: SyncResult;
  let noDateIds = new Set<number>();   // Return Date Follow-Up guests (status NO DATE)
  let heldPool: (HeldCar & { loc?: string | null })[] = [];
  let fullSuite: MakersSuite | null = null;   // kept for the next-flight search of guests who left their flight
  try {
    const suite = new MakersSuite();
    await suite.login(user, pass);
    fullSuite = suite;
    const [{ data: cars, error: cErr }, { data: fb, error: fErr }] = await Promise.all([
      admin.from('passengers').select('id,ticket,name,ret,status,deldate,return_flight,departure_time,return_operator,ts,archived_at,loc').in('status', ['PENDING', 'NO DATE']).limit(2000),
      admin.from('airvalet_manifest_feedback').select('manifest_name,system_name,verdict').limit(5000),
    ]);
    if (cErr || fErr) { await unlock(); return json(500, { ok: false, error: { code: 'LOOKUP_FAILED' } }); }
    const pool: HeldCar[] = (cars || []).filter((c) => !c.archived_at).map((c) => ({ ...c, checkin: parseDate(String(c.ts || '').split(',')[0]) }));
    noDateIds = new Set(pool.filter((c) => c.status === 'NO DATE').map((c) => c.id));
    heldPool = pool;
    result = await runSync(suite, { date, today, pool, feedback: (fb || []) as Feedback[], keySecret: Deno.env.get('MAKERS_SYNC_SECRET') || undefined });
  } catch (e) {
    const code = e instanceof MakersSuiteError ? e.code : 'READ_FAILED';
    console.log(JSON.stringify({ event: 'makers_sync.error', code, msg: (e as Error).message }));
    await admin.from('airvalet_manifest_scans').insert({ created_by: userId, service_date: date, result: { error: code }, usage: { mode: 'makers_sync', ok: false, cron: isCron } });
    // Owner 2026-11-06: a changed Makers page (or anything the read-only guard refused) = stop at once, change
    // nothing, tell the owner right away; the schedule stays stopped until it is fixed and a staff member runs
    // "Update from Makers" again.
    const pageChanged = code === 'LAYOUT' || code === 'BLOCKED';
    if (isCron || pageChanged || code === 'LOGIN_FAILED') {
      await notifyCategory(deps, 'DAILY', {
        title: pageChanged ? 'Makers robot STOPPED — Makers page changed' : 'Makers robot could not read the flights',
        body: code === 'LOGIN_FAILED' ? 'Makers Air Suite did not accept the login. Did the password change? Tell Matheus. The robot stopped trying.'
          : pageChanged ? 'Nothing was changed in Makers. The robot stopped and will not run again until it is fixed. Tell Matheus.'
          : 'Makers Air Suite did not answer as expected. Check the list by hand today.',
        url: '/?mf=1', tag: 'makers-sync-error' });
    }
    await unlock();
    return json(200, { ok: false, error: { code } });
  }

  const m = result.match;
  const surprises = m.matches.filter((x) => x.state === 'early' || x.state === 'late' || x.state === 'no_date').length + result.date_diffs.length;
  // Departures changed since the previous good reading of the same day (owner 2026-11-06: cancellations,
  // moves, tail/time swaps). The first reading of a day has nothing to compare with.
  const { data: prevRow } = await admin.from('airvalet_manifest_scans').select('created_at,result')
    .eq('service_date', date).eq('usage->>mode', 'makers_sync').eq('usage->>ok', 'true')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  let changes: { since: string; items: DepChange[]; lines: string[] } | null = null;
  // Keys of another kind (before HMAC, 2026-11-06) cannot be compared: counts only for that reading.
  const prevOut = (prevRow?.result?.outbound as DepFlight[] | undefined)?.map((f) => prevRow?.result?.kv === KEY_VERSION ? f : { ...f, ids: undefined });
  // Owner 2026-11-07: key version 3 counts people only (pets excluded) — a reading of another version counts
  // differently, so it is never compared (no false "1 cancelled" for a dog).
  if (prevRow && Array.isArray(prevOut) && Number(prevRow?.result?.kv || 0) >= 3) {
    const items = diffDepartures(prevOut, result.outbound as DepFlight[]);
    changes = { since: prevRow.created_at, items, lines: items.map(changeLine) };
  }
  // No-show watch (owner 2026-11-06): only guests WITH a car here (status PENDING, return today, Makers return —
  // Ascend / other boat are not in these lists). A guest who was on a flight in the previous reading and is on
  // none now = possible no-show (cancelled or rebooked). At 4:30 PM: everyone still not on any flight today.
  const prevForMoves = await prevMatches(date);
  type NoShow = { passenger_id: number; ticket: string; system_name: string; was_flight?: string; was_time?: string };
  let no_show: NoShow[] = [];
  let still_off: NoShow[] = [];
  if (date === today) {
    const opOk = (o: unknown) => !['ASCEND', 'OTHER'].includes(String(o || 'MAKERS').toUpperCase());
    const missing = (m.missing || []).filter((x) => opOk(x.operator));
    // Baseline = the previous reading of today, full or quick (a guest a quick check already reported is not
    // reported again).
    const prevList = ((prevForMoves || []) as { passenger_id: number; flight_number: string; arrival_time: string; kind: string }[])
      .filter((x) => x.kind !== 'surname_only');
    const prevBy = new Map(prevList.map((x) => [x.passenger_id, x]));
    no_show = missing.filter((x) => prevBy.has(x.passenger_id))
      .map((x) => ({ passenger_id: x.passenger_id, ticket: x.ticket, system_name: x.system_name, was_flight: prevBy.get(x.passenger_id)!.flight_number, was_time: prevBy.get(x.passenger_id)!.arrival_time }));
    if (noShowRun) still_off = missing.filter((x) => !prevBy.has(x.passenger_id)).map((x) => ({ passenger_id: x.passenger_id, ticket: x.ticket, system_name: x.system_name }));
  }
  // Flight changes since the previous reading of this day (full or quick). At 6 AM that is last night's 11 PM
  // reading, so the morning report says who changed overnight.
  const moves = prevForMoves ? diffMoves(prevForMoves, m.matches, new Set(heldPool.map((c) => c.id)), new Set(no_show.map((x) => x.passenger_id))) : [];
  if (fullSuite) await findNext(fullSuite, moves);
  if (moves.length) { await applyMoves(moves, heldPool); await logMoves(moves, heldPool, date); }
  const saved = {
    kv: KEY_VERSION,
    moves,
    no_show, still_off,
    changes,
    date: result.date, inbound: result.inbound, outbound: result.outbound, matches: m.matches, missing: m.missing,
    date_diffs: result.date_diffs, no_return: result.no_return, not_found_list: result.not_found_list, checked: result.checked, not_found: result.not_found, warnings: result.warnings,
    followup_seen: result.followup_seen,
  };
  await admin.from('airvalet_manifest_scans').insert({
    created_by: userId, service_date: date, pages: result.inbound.length, manifest_rows: m.manifest_rows, matched: m.matches.length,
    surprises, missing: m.missing.length, result: saved, usage: { mode: 'makers_sync', ok: true, cron: isCron, secs: Math.round((Date.now() - t0) / 1000) },
  });
  await saveAscend(date, ascendOfRun(result.outbound));
  // Check-in name suggestions (owner 2026-11-06): this day's FXE departures, name only, replaced on every
  // reading; anything older than today is deleted. Never in the scan result or in this response.
  // A full run that read the day fine may clear it (everyone cancelled); the live reading may not.
  const namesSaved = await saveNames(date, result.names, true);
  if (isCron && summaryRun) {
    await notifyCategory(deps, 'DAILY', { title: `Makers ${date === today ? 'today' : 'tomorrow'} · ${dayLabel(date)}`,
      body: summaryText(result) + (moves.length ? ` Flight changes since last reading: ${moves.length}.` : ''), url: '/?mf=1', tag: `makers-sync-${date}` });
  }
  await pushMoves(moves, date);
  await alertOpChecks(m.matches, heldPool, date);
  if (no_show.length) {
    await notifyCategory(deps, 'DAILY', { title: `Possible no-show · ${no_show.map((x) => x.ticket).join(', ')}`.slice(0, 60),
      body: no_show.map((x) => `${x.system_name} (#${x.ticket}) is no longer on flight ${x.was_flight}${x.was_time ? ' ' + x.was_time : ''}`).join('\n') + '\nCheck with Makers.',
      url: '/?mf=1', tag: `makers-noshow-${date}` });
  }
  if (still_off.length) {
    await notifyCategory(deps, 'DAILY', { title: `Not on a Makers flight · ${still_off.length} car${still_off.length === 1 ? '' : 's'}`,
      body: still_off.slice(0, 5).map((x) => `${x.system_name} (#${x.ticket})`).join('\n') + (still_off.length > 5 ? `\n+${still_off.length - 5} more` : '') + '\nCheck before the last flights.',
      url: '/?mf=1', tag: `makers-stilloff-${date}` });
  }
  // Return Date Follow-Up guests the robot found (owner 2026-11-06): on a flight that day, or a return booked in Makers.
  const fuLines = [
    ...result.followup_seen.map((f) => `${f.system_name}: ${f.direction === 'out' ? 'flying out' : 'coming back'} ${f.route} flight ${f.flight}${f.time ? ' ' + f.time : ''}`),
    ...result.date_diffs.filter((d) => noDateIds.has(d.passenger_id)).map((d) => `${d.system_name}: return booked ${d.makers} in Makers`),
  ];
  if (fuLines.length) {
    await notifyCategory(deps, 'DAILY', { title: 'Follow-up guest found', body: fuLines.slice(0, 4).join('\n') + (fuLines.length > 4 ? `\n+${fuLines.length - 4} more` : ''),
      url: '/?mf=1', tag: `makers-followup-${date}` });
  }
  // Any run (robot or Update button) that finds departures changed tells the phones/iPad: resend the picture.
  if (changes && changes.items.length) {
    await notifyCategory(deps, 'DAILY', { title: `Departures changed · ${date === today ? 'today' : 'tomorrow'}`,
      body: changes.lines.slice(0, 4).join('\n') + (changes.lines.length > 4 ? `\n+${changes.lines.length - 4} more` : '') + '\nResend the picture.',
      url: '/?mf=1', tag: `makers-changes-${date}` });
  }
  await unlock();
  // The scheduler's copy of the answer is kept by pg_net (net._http_response): counts only, no names.
  if (isCron) return json(200, { ok: true, date, names_saved: namesSaved, inbound: result.inbound.length, outbound: result.outbound.length,
    matches: m.matches.length, missing: m.missing.length, changes: changes ? changes.items.length : 0 });
  return json(200, { ok: true, created_at: new Date().toISOString(), names_saved: namesSaved, ...saved });
});
