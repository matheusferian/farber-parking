// printer-poll — Epson Server Direct Print endpoint (owner 2026-11-27: print automatically from AirValet,
// not from the owner's Mac). The thermal printer TM-m30II in the hangar asks this URL every few seconds:
//   ConnectionType=GetRequest  → we answer with the slips that are due (or nothing)
//   ConnectionType=SetResponse → the printer tells us if it printed
// 8 AM: today's cars not printed yesterday. 2 PM: tomorrow, flights landing up to 1 PM.
// Public endpoint: deploy with --no-verify-jwt; protected by the secret ?k= (PRINTER_POLL_KEY), set only in the printer.
// Owner 2026-11-27: the hangar TM-m30II has no Server Direct Print, so the KIOSK iPad asks instead
// ({action:'due'} / {action:'done'} with the staff login) and sends the slips to the printer itself.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildSlips, dueJob, eposXml, keepFor, printRequestInfo, type Match, type Pax } from '../_shared/print/slips.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const TZ = 'America/New_York';
const ALLOWED_ORIGINS = ['https://airvalet.farberos.com'];
const corsOf = (origin: string | null): Record<string, string> => ({ 'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, prefer', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' });
const nothing = () => new Response('', { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
const xml = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });

function etParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, minute: +p.minute, weekday: p.weekday };
}
const addDay = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const retOf = (iso: string) => { const [y, m, d] = iso.split('-'); return `${+m}/${+d}/${y}`; };
const dayLabel = (iso: string) => { const d = new Date(iso + 'T12:00:00Z'); return `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${iso.slice(5, 7)}/${iso.slice(8, 10)}`; };

function sameKey(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}

async function latestMatches(date: string, modes = ['makers_sync', 'makers_watch']): Promise<{ matches: Match[]; at: string | null }> {
  const { data } = await admin.from('airvalet_manifest_scans').select('created_at,result').eq('service_date', date)
    .in('usage->>mode', modes).eq('usage->>ok', 'true').order('created_at', { ascending: false }).limit(10);
  for (const r of data || []) { const m = r.result?.matches; if (Array.isArray(m) && m.length) return { matches: m, at: r.created_at }; }
  return { matches: [], at: null };
}

type Picked = { jobId: string; epos: string; flights: number; cars: number };
// The print that is due now, claimed for 3 minutes so no other device prints it too. null = nothing to print.
async function pick(): Promise<Picked | null> {
  const now = new Date(), et = etParts(now);
  const job = dueJob(et.date, addDay(et.date, 1), et.hour);
  if (!job) return null;
  const { data: row } = await admin.from('airvalet_print_jobs').select('*').eq('job_key', job.key).maybeSingle();
  if (row && (row.status === 'printed' || row.status === 'empty')) return null;
  if (row && (row.attempts || 0) >= 3) return null;
  if (row && row.status === 'sent' && Date.now() - new Date(row.sent_at).getTime() < 3 * 60_000) return null;
  const { matches, at } = await latestMatches(job.date);
  // 2 PM: wait for the 1:45 PM reading of tomorrow (until 3:30 PM at the latest).
  if (job.kind === 'pm') {
    const fresh = at && etParts(new Date(at)).date === et.date && etParts(new Date(at)).hour >= 13;
    if (!fresh && (et.hour < 15 || (et.hour === 15 && et.minute < 30))) return null;
  }
  let skip = new Set<number>();
  if (job.kind === 'am') {
    // Owner 2026-11-30: the 8 AM slips skip only cars that really came out on yesterday's 2 PM paper with
    // the same flight. A 2 PM print that only waited in an iPad queue ('queued on device') does not count,
    // and a car whose flight/time/return date changed after the 2 PM slips prints again (Tuthill RV → WM).
    const { data: prev } = await admin.from('airvalet_print_jobs').select('passenger_ids,sent_at,last_result').eq('job_key', `pm-${job.date}`).eq('status', 'printed').maybeSingle();
    if (prev && !/queued on device/i.test(String(prev.last_result || ''))) {
      skip = new Set(((prev.passenger_ids || []) as (number | string)[]).map(Number));
      if (skip.size && prev.sent_at) {
        // A real change only: "Blank → DD" right after the 2 PM print is the app filling in what the slip
        // already showed (from the Makers reading), not a new flight.
        const { data: moved } = await admin.from('activity_log').select('passenger_id,old_value,new_value').in('passenger_id', [...skip])
          .in('field_name', ['return_flight', 'departure_time', 'ret']).gt('created_at', prev.sent_at);
        const blank = (v: unknown) => !String(v ?? '').trim() || /^blank$/i.test(String(v).trim());
        for (const m of moved || []) {
          if (blank(m.old_value) || String(m.old_value).trim() === String(m.new_value ?? '').trim()) continue;
          skip.delete(Number(m.passenger_id));
        }
      }
    }
  }
  const { data: pax } = await admin.from('passengers').select('id,name,return_flight,departure_time,return_operator,delivery_at_customs,not_returning_with_makers_air').eq('ret', retOf(job.date)).eq('status', 'PENDING');
  const slips = buildSlips(((pax || []) as Pax[]).filter((p) => !skip.has(p.id)), matches, keepFor(job.kind));
  const ids = slips.flatMap((s) => s.ids);
  const base = { job_key: job.key, kind: job.kind, service_date: job.date, updated_at: now.toISOString() };
  if (!slips.length) {
    if (!row) await admin.from('airvalet_print_jobs').upsert({ ...base, status: 'empty', passenger_ids: [] }, { onConflict: 'job_key', ignoreDuplicates: true });
    else await admin.from('airvalet_print_jobs').update({ status: 'empty', updated_at: base.updated_at }).eq('job_key', job.key).eq('attempts', row.attempts);
    return null;
  }
  const attempts = (row?.attempts || 0) + 1;
  const claim = { ...base, status: 'sent', attempts, sent_at: now.toISOString(), passenger_ids: ids, flights: slips.length };
  // Claim it (two devices asking at once: only one wins).
  const won = row
    ? (await admin.from('airvalet_print_jobs').update(claim).eq('job_key', job.key).eq('attempts', row.attempts).select('job_key')).data
    : (await admin.from('airvalet_print_jobs').upsert(claim, { onConflict: 'job_key', ignoreDuplicates: true }).select('job_key')).data;
  if (!won || !won.length) return null;
  const h12 = `${et.hour % 12 || 12}:${String(et.minute).padStart(2, '0')} ${et.hour < 12 ? 'AM' : 'PM'}`;
  const stamp = `Printed ${et.date.slice(5, 7)}/${et.date.slice(8, 10)} ${h12} - AirValet by Farber Parking`;
  console.log(JSON.stringify({ event: 'print_sent', job: job.key, attempts, flights: slips.length, cars: ids.length }));
  return { jobId: `${job.key}~${attempts}`, epos: eposXml(slips, dayLabel(job.date), stamp), flights: slips.length, cars: ids.length };
}

// Owner 2026-12-05 ("manda pelo ipad"): a key tag queued by staff ({action:'queue'}) goes out on the iPad's
// next ask, before the slips. Same claim rules: 3 minutes per try, 3 tries, then left alone (12 h at most).
type TagPicked = { jobId: string; soap: string };
async function pickTag(): Promise<TagPicked | null> {
  const since = new Date(Date.now() - 12 * 3600_000).toISOString();
  const { data: rows } = await admin.from('airvalet_print_jobs').select('job_key,status,attempts,sent_at,soap')
    .eq('kind', 'tag').in('status', ['queued', 'sent']).lt('attempts', 3).gt('created_at', since).order('created_at', { ascending: true }).limit(10);
  for (const row of rows || []) {
    if (!row.soap) continue;
    if (row.status === 'sent' && row.sent_at && Date.now() - new Date(row.sent_at).getTime() < 3 * 60_000) continue;
    const attempts = (row.attempts || 0) + 1, now = new Date().toISOString();
    const { data: won } = await admin.from('airvalet_print_jobs').update({ status: 'sent', attempts, sent_at: now, updated_at: now })
      .eq('job_key', row.job_key).eq('attempts', row.attempts || 0).select('job_key');
    if (!won || !won.length) continue;
    console.log(JSON.stringify({ event: 'print_sent', job: row.job_key, attempts }));
    return { jobId: `${row.job_key}~${attempts}`, soap: row.soap };
  }
  return null;
}

async function getRequest(): Promise<Response> {
  const p = await pick();
  return p ? xml(printRequestInfo(p.epos, p.jobId)) : nothing();
}

async function markDone(jobId: string, ok: boolean, note: string) {
  const key = String(jobId || '').split('~')[0];
  if (!/^(am|pm)-\d{4}-\d{2}-\d{2}$/.test(key) && !/^tag-\d+-\d+$/.test(key)) return;
  await admin.from('airvalet_print_jobs').update({ status: ok ? 'printed' : 'failed', printed_at: ok ? new Date().toISOString() : null,
    last_result: note.slice(0, 500), updated_at: new Date().toISOString() }).eq('job_key', key);
  console.log(JSON.stringify({ event: 'print_result', job: key, ok }));
}

const OPS = ['ADMIN', 'MANAGER', 'IPAD_OPS', 'IPHONE_OPS'];
const jsonRes = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
// Owner 2026-12-08: "caso precisamos reimprimir hoje, não temos essa opção" — a button on the iPad lists
// today's or tomorrow's flights (newest Makers reading, the 5-minute one included) and prints the ones
// picked. Nothing is claimed or marked: the 8 AM / 2 PM automatic prints stay as they are.
type SlipRow = { key: string; flight: string; time: string; cars: number; changed_at: string | null };
async function reprint(day: string, only: string[] | null) {
  const et = etParts();
  const date = day === 'tomorrow' ? addDay(et.date, 1) : et.date;
  const [{ matches, at }, { data: pax }, { data: scans }] = await Promise.all([
    latestMatches(date, ['makers_sync', 'makers_watch', 'makers_live']),
    admin.from('passengers').select('id,name,return_flight,departure_time,return_operator,delivery_at_customs,not_returning_with_makers_air').eq('ret', retOf(date)).eq('status', 'PENDING'),
    admin.from('airvalet_manifest_scans').select('created_at,result->moves').eq('service_date', date).eq('usage->>ok', 'true')
      .not('result->moves', 'is', null).order('created_at', { ascending: false }).limit(300),
  ]);
  const slips = buildSlips((pax || []) as Pax[], matches, keepFor('am'));
  // Last time the robot saw this flight change (plane, time, guests moved), shown next to it.
  const changed = new Map<string, string>();
  for (const r of (scans || []) as { created_at: string; moves: unknown }[]) {
    if (!Array.isArray(r.moves)) continue;
    for (const m of r.moves as { flight?: string | number }[]) {
      const f = String(m?.flight ?? '').trim(); if (f && !changed.has(f)) changed.set(f, r.created_at);
    }
  }
  const rows: SlipRow[] = slips.map((s) => ({ key: `${s.time}|${s.flight}`, flight: s.flight, time: s.time, cars: s.names.length,
    changed_at: changed.get((s.flight.split('#')[1] || '').trim()) || null }));
  let soap: string | null = null;
  if (only && only.length) {
    const pick = slips.filter((s) => only.includes(`${s.time}|${s.flight}`));
    if (pick.length) {
      const h12 = `${et.hour % 12 || 12}:${String(et.minute).padStart(2, '0')} ${et.hour < 12 ? 'AM' : 'PM'}`;
      const stamp = `Printed ${et.date.slice(5, 7)}/${et.date.slice(8, 10)} ${h12} - AirValet by Farber Parking`;
      soap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' + eposXml(pick, dayLabel(date), stamp) + '</s:Body></s:Envelope>';
      console.log(JSON.stringify({ event: 'slips_reprint', date, flights: pick.length, cars: pick.reduce((n, s) => n + s.names.length, 0) }));
    }
  }
  return { ok: true, date, day_label: dayLabel(date), now: `${String(et.hour).padStart(2, '0')}:${String(et.minute).padStart(2, '0')}`, at, flights: rows, soap };
}

async function appRequest(req: Request): Promise<Response> {
  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return jsonRes(401, { ok: false, error: { code: 'UNAUTHENTICATED' } });
  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const [{ data: u }, { data: role, error: roleErr }] = await Promise.all([caller.auth.getUser(), caller.rpc('current_user_role')]);
  if (roleErr || !u?.user) return jsonRes(401, { ok: false, error: { code: 'UNAUTHENTICATED' } });
  if (!OPS.includes(String(role))) return jsonRes(403, { ok: false, error: { code: 'FORBIDDEN' } });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body.action === 'queue') {
    // A key tag as the app prints it (one SOAP envelope with one epos-print page), for one passenger.
    const soap = String(body.soap || ''), pid = Number(body.passenger_id), ticket = String(body.ticket || '').slice(0, 40);
    if (!Number.isInteger(pid) || pid <= 0 || soap.length > 200_000 || !soap.startsWith('<s:Envelope')
        || (soap.match(/<epos-print[\s>]/g) || []).length !== 1 || !soap.endsWith('</s:Envelope>')) {
      return jsonRes(400, { ok: false, error: { code: 'BAD_TAG' } });
    }
    const { data: pax } = await admin.from('passengers').select('id,ticket').eq('id', pid).maybeSingle();
    if (!pax) return jsonRes(404, { ok: false, error: { code: 'NO_PASSENGER' } });
    const key = `tag-${pid}-${Date.now()}`, now = new Date().toISOString();
    const { error } = await admin.from('airvalet_print_jobs').insert({ job_key: key, kind: 'tag', service_date: etParts().date, status: 'queued',
      attempts: 0, passenger_ids: [pid], flights: 0, soap, ticket: ticket || pax.ticket, created_by: u.user.email || u.user.id, updated_at: now });
    if (error) return jsonRes(500, { ok: false, error: { code: 'QUEUE_FAILED' } });
    console.log(JSON.stringify({ event: 'tag_queued', job: key }));
    return jsonRes(200, { ok: true, job: key });
  }
  if (body.action === 'due') {
    const t = await pickTag();
    if (t) return jsonRes(200, { ok: true, job: t.jobId, soap: t.soap, flights: 0, cars: 1 });
    const p = await pick();
    if (!p) return jsonRes(200, { ok: true, job: null });
    const soap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' + p.epos + '</s:Body></s:Envelope>';
    return jsonRes(200, { ok: true, job: p.jobId, soap, flights: p.flights, cars: p.cars });
  }
  if (body.action === 'slips') {
    const day = body.day === 'tomorrow' ? 'tomorrow' : 'today';
    const only = Array.isArray(body.print) ? (body.print as unknown[]).map(String).slice(0, 40) : null;
    return jsonRes(200, await reprint(day, only));
  }
  if (body.action === 'done') {
    await markDone(String(body.job || ''), body.ok === true, `ipad ${u.user.email || u.user.id}: ${body.ok === true ? (body.queued ? 'queued on device' : 'printed') : 'printer refused'}`);
    return jsonRes(200, { ok: true });
  }
  return jsonRes(400, { ok: false, error: { code: 'BAD_ACTION' } });
}

async function setResponse(form: URLSearchParams): Promise<Response> {
  const file = form.get('ResponseFile') || '';
  const jobId = (file.match(/<printjobid>([^<]*)<\/printjobid>/) || [])[1] || '';
  await markDone(jobId, /success="true"/.test(file), file);
  return nothing();
}

Deno.serve(async (req) => {
  const CORS = corsOf(req.headers.get('Origin'));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const k = new URL(req.url).searchParams.get('k') || '';
  if (!k) {
    try { const r = await appRequest(req); Object.entries(CORS).forEach(([a, b]) => r.headers.set(a, b)); return r; }
    catch (e) { console.log(JSON.stringify({ event: 'print_error', error: String(e).slice(0, 200) })); return new Response('{"ok":false}', { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } }); }
  }
  if (!sameKey(k, Deno.env.get('PRINTER_POLL_KEY') || '')) return new Response('forbidden', { status: 403 });
  if (req.method !== 'POST') return nothing();
  const form = new URLSearchParams(await req.text());
  try {
    const type = form.get('ConnectionType');
    if (type === 'GetRequest') return await getRequest();
    if (type === 'SetResponse') return await setResponse(form);
  } catch (e) { console.log(JSON.stringify({ event: 'print_error', error: String(e).slice(0, 200) })); }
  return nothing();
});
