// node --test tests/v2-F.test.mjs
// v2-F: the owner's decisions of 2026-12-09 (RESUMO_TDAH), checked on the real code of index.html / utils.js /
// service-worker.js and on migration 20261173 (not applied). Fictitious names only (FAKERSON, EXEMPLO).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('index.html'), css = read('styles.css'), sw = read('service-worker.js'), utils = read('utils.js');
const sql = read('migrations/20261173_airvalet_car_travelers.sql'), rb = read('migrations/20261173_airvalet_car_travelers_rollback.sql');
const between = (a, b, from = 0) => { const i = html.indexOf(a, from); const j = html.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, `block ${a}`); return html.slice(i, j); };
const roles = () => { const c = {}; vm.createContext(c); vm.runInContext(between('var TAB_VISIBILITY_BY_ROLE = {', 'function applyRoleNavVisibility') , c); return c.TAB_VISIBILITY_BY_ROLE; };

// ── #1 light save ──
test('#1 SAVE_LIGHT is on (owner 12/09, replaces D133)', () => {
  assert.match(html, /\nvar SAVE_LIGHT = true;/);
});

// ── #2 prefix + counter ──
const sms = {};
vm.createContext(sms);
vm.runInContext(between('// PROPOSAL (juridico, D98)', 'function onInboxDraft('), sms);
vm.runInContext(between('function smsIsGsm(', '\n', html.indexOf('function smsIsGsm(') - 1), sms);
vm.runInContext(between('var QR_BUILTIN = [', 'var QR_ICON'), sms);

test('#2 "Makers Air Valet: " goes in front of quick replies and free text, all 4 replies stay 1 text', () => {
  assert.equal(sms.SMS_PREFIX_ON, true);
  for (const q of sms.QR_BUILTIN) {
    const fin = sms.smsFinalBody(q.text, true);
    assert.ok(fin.startsWith('Makers Air Valet: '), q.key);
    assert.equal(sms.smsSegmentsEstimate(fin), 1, q.key);
  }
});

test('#2 counter: 142 typed = 1 text; 143 says it goes as 2 texts (prefix counted)', () => {
  const t144 = 'a'.repeat(142), t145 = 'a'.repeat(143);
  const c1 = sms.smsCountLine(t144, sms.smsFinalBody(t144, true));
  assert.equal(c1.seg, 1); assert.equal(c1.text, '142/142');
  const c2 = sms.smsCountLine(t145, sms.smsFinalBody(t145, true));
  assert.equal(c2.seg, 2); assert.match(c2.text, /^143\/142 · goes as 2 texts$/);
  // chat (no SMS): no prefix, room is the plain 160
  const c3 = sms.smsCountLine(t145, sms.smsFinalBody(t145, false));
  assert.equal(c3.seg, 1); assert.equal(c3.text, '143/160');
  // the box leaves room for the prefix under the server's 480
  assert.ok(html.includes("maxlength=\"' + (SMS_PREFIX_ON ? 480 - SMS_PREFIX.length : 480) + '\""));
});

test('#2 free text from iPhone Messages and the mock compose also start with the brand', () => {
  assert.ok(html.includes("body:(SMS_PREFIX_ON&&!guestPhoneIntl(r.phone))?SMS_PREFIX:''"));
  assert.ok(html.includes("body:smsFinalBody(String(body||'').trim(),true)"));
});

// ── #3 dashboard tag: no name (unchanged) ──
test('#3 the dashboard tag still has no passenger name', () => {
  const f = between('async function printDashboardTicket(', '\nasync function ');
  assert.ok(!/\.name\b/.test(f), 'printDashboardTicket reads no name');
});

// ── #4 / #5 roles ──
test('#5 IPHONE_OPS sees Reports; #4 every Reports role sees the same tips (no role gate in Reports)', () => {
  const R = roles();
  assert.ok(R.IPHONE_OPS.includes('reports'));
  assert.equal(JSON.stringify(R.TV_ONLY), '[]');
  assert.ok(R.IPHONE_OPS.includes('closingreport'), 'D123 stays');
  assert.ok(!R.IPHONE_OPS.includes('report'), 'the old Report never on the iPhone');
  // ADMIN / IPAD_OPS / MANAGER get Reports from the loop at the top of Reports v2
  assert.ok(html.includes("if (l.indexOf('report') !== -1 && l.indexOf('reports') === -1) l.push('reports');"));
  const rp = between('// ══ REPORTS v2 (etapa D) START', '// ══ REPORTS v2 (etapa D) END');
  const uses = rp.match(/_currentUserRole/g) || [];
  assert.equal(uses.length, 3, 'only rpCanClose / rpCanOld read the role');
  assert.ok(/Total tips/.test(rp) && /Tips per day/.test(rp));
  // the tab is in the side menu that "More" opens on the iPhone
  assert.match(html, /<div class="tab" data-t="reports" onclick="rpOpen\(\)">/);
});

// ── #6 / #7 ──
test('#6 the week is Monday to Sunday; #7 the iPhone bar has New in the middle', () => {
  const c = {}; vm.createContext(c);
  vm.runInContext(between('function rpParse(', 'function rpMonthEnd('), c);
  assert.equal(c.rpWeekStart('2026-12-09'), '2026-12-07');   // Wed → Mon
  assert.equal(c.rpWeekStart('2026-12-13'), '2026-12-07');   // Sun → the Monday before
  assert.equal(c.rpWeekStart('2026-12-14'), '2026-12-14');
  const bar = between('<nav class="ibar" id="iBar"', '</nav>');
  assert.deepEqual([...bar.matchAll(/data-go="(\w+)"/g)].map(m => m[1]), ['day', 'all', 'new', 'messages', 'more']);
});

// ── #9 rear photo only (owner 12/09: "somente traseira por enquanto") ──
test('#9 the check-in asks for the REAR photo only; no 5-angle code on this branch', () => {
  const c = {}; vm.createContext(c);
  vm.runInContext(html.match(/var CI2_SHOTS = [^\n]+/)[0], c);
  assert.deepEqual(JSON.parse(JSON.stringify(c.CI2_SHOTS)), [['rear', 'Rear', 'Plate in frame']]);
  const auto = between('async function ci2ShotAuto(', '\n}\n');
  assert.ok(auto.includes("ci2ShotStore('rear', p)") && !auto.includes("done('front')"));
  assert.ok(!html.includes('This is the front. The valet pass shows the rear'));
  assert.ok(!/5[- ]angle|Guided 5/i.test(html.replace(/5 angles \+ damage need the owner's OK/, '')), 'no 5-angle switch');
  const take = between('async function carPhotoTake(', '\n}\n');
  assert.ok(take.includes("var angle = forceAngle === 'front' ? 'front' : 'rear';"), 'car card Take photo = rear');
});

// ── #10 Tasks and the old Report ──
test('#10 Tasks and the old Report have no visible entry; pages, functions and data stay', () => {
  assert.match(css, /body:not\(\.tv-active\) \.tabs \.tab\.tab-tasks\{display:none\}/);
  assert.ok(!html.includes('onclick="navOpenTasks()"'), 'no Open Tasks button');
  assert.ok(html.includes('id="pane-tasks"') && /function renderTasks\(\)/.test(html) && /function sendTaskConfirmationSms\(/.test(html));
  assert.ok(html.includes("if (old) old.hidden = true;"), 'Reports → Old Report row always hidden');
  assert.ok(/function rpCanOld\(\)\{[^\n]*_currentUserRole === 'ADMIN'/.test(html), 'Debug line for ADMIN only');
  assert.ok(html.includes('id="pane-report"') && html.includes('class="dbg-quiet-lnk" onclick="rpOpenOld()"'));
  assert.ok(html.includes("last.t === 'tasks' || last.t === 'report'"), 'never restored as the last page');
  // the approximate date is still confirmed from the car card
  assert.ok(html.includes('onclick="sendReturnDateConfirmationSms(\'+r.id+\')">Send confirmation</button>'));
});

// ── #11 version ──
test('#11 v284 once, in the service worker and in the side menu', () => {
  assert.equal((sw.match(/var CACHE_VERSION = '([^']+)'/) || [])[1], 'v284');
  assert.match(sw, /\/\/ v284: /);
  assert.ok(html.includes('<div class="sb-version" id="sbVersion">AirValet v284</div>'));
});

// ── #8 family phase 1 ──
const u = {}; vm.createContext(u); vm.runInContext(utils, u);
const NOW = Date.parse('2026-12-09T09:00:00-05:00');
const rows = () => u.mkRowsFrom([
  { name: 'JOHN FAKERSON', flight: '704', dep_at: '2026-12-09T15:00:00-05:00', d: 0 },
  { name: 'MARY FAKERSON', flight: '704', dep_at: '2026-12-09T15:00:00-05:00', d: 0 },
  { name: 'TIM FAKERSON JR', flight: '704', dep_at: '2026-12-09T15:00:00-05:00', d: 0 },
  { name: 'ANN FAKERSON', flight: '712', dep_at: '2026-12-09T17:00:00-05:00', d: 0 },      // other flight
  { name: 'PAUL EXEMPLO', flight: '704', dep_at: '2026-12-09T15:00:00-05:00', d: 0 },      // other family
  { name: 'MARY FAKERSON', flight: '704', dep_at: '2026-12-10T15:00:00-05:00', d: 1 },     // same number, tomorrow
  { name: 'OLD FAKERSON', flight: '704', dep_at: '2026-12-09T15:00:00-05:00', d: 0, gone: true },
], NOW);

test('#8 Traveling with: same last name on the same flight and day only, never the picked person', () => {
  const R = rows();
  const john = R.find(r => r.name === 'JOHN FAKERSON');
  const S = (row) => Array.from(u.trvSuggestFrom(R, row, NOW));
  assert.deepEqual(S(john), ['MARY FAKERSON', 'TIM FAKERSON JR']);
  assert.deepEqual(S(R.find(r => r.name === 'PAUL EXEMPLO')), []);
  assert.deepEqual(S(null), []);
  assert.equal(u.trvNorm("  mary   o'fakerson-smith 3 "), "MARY O'FAKERSON-SMITH");
  assert.equal(u.trvNameOk('MARY'), false); assert.equal(u.trvNameOk('mary fakerson'), true);
});

// the family module + delivery choice, run for real with a stubbed DOM-less context
const fam = {
  localStorage: { _s: {}, getItem(k) { return this._s[k] ?? null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
  isTvMode: () => false, _currentUserRole: 'IPAD_OPS', _currentUserEmail: 'ipad@test.invalid', _authToken: 't', navigator: { onLine: true }, data: [], console,
  setTimeout: () => 0, clearTimeout() {},
  escapeHTML: s => String(s), showMsg() {}, sbLog() {}, document: { getElementById: () => null, querySelector: () => null },
};
vm.createContext(fam);
vm.runInContext(utils, fam);
vm.runInContext(between('// ══ v2-F FAMILY, PHASE 1', '// ── AUTHORIZED PICKUP AT DELIVERY'), fam);
vm.runInContext(between('function pickupTravelers(', 'function pickupReleaseRender('), fam);
vm.runInContext(between('function hasPickupAuth(', '\n'), fam);
vm.runInContext(between('function pickupReleaseChoice(', '\nasync function deliverWithTip('), fam);

test('v280: while 20261173 is not applied (SRV_ON.travelers=false) the app never calls the travelers RPCs', async () => {
  let calls = 0; fam.SRV_ON = { travelers: false }; fam.vpRpc = async () => { calls++; return []; };
  assert.equal(await fam.trvLoad(true), false); assert.equal(calls, 0); assert.equal(fam.trvOn(), false);
  assert.match(html, /var SRV_ON = \{ names_v2: false[^}]*travelers: false[^}]*sms_decline: false/);
  assert.match(html, /useV2 = SRV_ON\.names_v2 &&/);
  assert.match(html, /if \(SRV_ON\.sms_decline\) try \{ vpRpc\('airvalet_sms_staff_opt_out'/);
  assert.match(html, /if \(SRV_ON\.sms_decline\) try \{ vpRpc\('airvalet_sms_record_decline'/);
});

test('#8 without the table (migration not applied) everything stays hidden and delivery is as before', async () => {
  fam.SRV_ON = { travelers: true };
  fam.vpRpc = async () => { const e = new Error('Could not find the function public.airvalet_car_travelers_active'); e.status = 404; throw e; };
  assert.equal(await fam.trvLoad(true), false);
  assert.equal(fam.trvOn(), false);
  fam._trv.byPid[5] = [{ name: 'MARY FAKERSON', may: true }];   // even with stale data in memory
  assert.deepEqual(Array.from(fam.trvList(5)), []);
  assert.equal(fam.pickupReleaseChoice({ id: 5, name: 'JOHN FAKERSON' }), null);
  assert.equal(fam.trvPanelHtml({ id: 5, status: 'PENDING' }) === '' || fam.trvOn() === false, true);
});

test('#8 with the table: lists load (TV and other roles never ask), a traveler needs the photo ID', async () => {
  let calls = 0;
  fam.vpRpc = async (fn) => { calls++; assert.equal(fn, 'airvalet_car_travelers_active'); return [{ id: 1, pid: 5, name: 'MARY FAKERSON', source: 'SAME_SURNAME_FLIGHT', may: true }, { id: 2, pid: 5, name: 'KIM FAKERSON', source: 'TYPED', may: false }]; };
  assert.equal(await fam.trvLoad(true), true);
  assert.equal(fam.trvOn(), true);
  assert.deepEqual(Array.from(fam.pickupTravelers({ id: 5 }), x => x.name), ['MARY FAKERSON'], 'may_pick_up = false is not offered');
  // TV never loads them
  fam.isTvMode = () => true; const n = calls; assert.equal(await fam.trvLoad(true), false); assert.equal(calls, n); assert.equal(fam.trvOn(), false); fam.isTvMode = () => false;
  fam._currentUserRole = 'TV_ONLY'; assert.equal(await fam.trvLoad(true), false); fam._currentUserRole = 'IPAD_OPS';
  // delivery choice
  const r = { id: 5, name: 'JOHN FAKERSON' };
  let picked = null, idOk = false;
  fam.document = {
    getElementById: id => id === 'tipPickup' ? { hidden: false, dataset: { pid: '5' } } : id === 'relIdOk' ? { checked: idOk } : null,
    querySelector: () => picked,
  };
  picked = { value: 'GUEST' }; assert.equal(fam.pickupReleaseChoice(r), null, 'passenger on the ticket: nothing recorded, as before');
  picked = { value: 'T:0' }; idOk = false; assert.deepEqual(JSON.parse(JSON.stringify(fam.pickupReleaseChoice(r))), { error: 'Confirm the photo ID before delivering.' });
  idOk = true; const rel = fam.pickupReleaseChoice(r);
  assert.equal(rel.released_to_kind, 'TRAVELER'); assert.equal(rel.released_to_name, 'MARY FAKERSON'); assert.equal(rel.released_id_checked, true);
});

test('#8 traveler names never reach SMS, TV, tags, pass or the activity log', () => {
  // every use of the lists sits in the family module, the check-in, the car card, the delivery or the manifest
  const allowed = new Set(['trvOn', 'trvLoad', 'trvList', 'trvSave', 'trvPendingGet', 'trvPendingPut', 'trvAdoptSynced', 'trvEditorHtml', 'trvBind',
    'ci2TrvRender', 'ci2TrvRepick', 'ci2TrvPersist', 'trvPanelHtml', 'trvPanelFill', 'pickupTravelers', 'pickupReleaseRender', 'pickupReleaseChoice',
    'ci2MkRefresh', 'ci2Open', 'ci2MkFlight', 'ci2Create', 'mfVerdict', 'avSignOutWipe', 'showDet', 'offlineSyncPending', 'deliverWithTip', 'kioskNeSteps']);
  const modA = html.indexOf('// ══ v2-F FAMILY, PHASE 1'), modB = html.indexOf('// ── AUTHORIZED PICKUP AT DELIVERY');
  const fnAt = i => { const m = [...html.slice(0, i).matchAll(/(?:async\s+)?function\s+(\w+)\s*\(/g)].pop(); return m ? m[1] : '?'; };
  for (const m of html.matchAll(/\b(trvList|_trv\b|trvSave|ci2TrvRender|ci2TrvPersist|trvPanelHtml|trvAdoptSynced|airvalet_car_travelers_\w+)/g)) {
    if (m.index > modA && m.index < modB) continue;   // the module itself
    const f = fnAt(m.index);
    assert.ok(allowed.has(f) || /^trv|^ci2Trv/.test(f), `${m[1]} used in ${f}()`);
  }
  // the TV, the tags and the welcome texts never touch them
  for (const f of ['async function printKeyTicket(', 'async function printDashboardTicket(', 'function buildWelcomeSms(', 'function tvDoRender(']) {
    const body = between(f, '\n}\n');
    assert.ok(!/trv|traveler|car_travelers/i.test(body), f);
  }
  // activity log: counts only
  assert.ok(html.includes("' | Released to a traveler on the ticket (photo ID checked)'"));
  for (const m of html.matchAll(/sbLog\([^\n]*Traveling with[^\n]*/g)) assert.ok(!/x\.name|t\.name|manifest_name/.test(m[0]), m[0]);
});

test('#8 migration 20261173: closed table, ops-only RPCs, ID guard, 30-day purge, exact rollback', () => {
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.airvalet_car_travelers from public, anon, authenticated;/);
  assert.ok(!/grant [^;]* on table public\.airvalet_car_travelers/i.test(sql), 'no direct grant on the table');
  for (const fn of ['airvalet_car_travelers_set', 'airvalet_car_travelers_add', 'airvalet_car_travelers_active']) {
    const body = sql.slice(sql.indexOf('function public.' + fn + '('), sql.indexOf('end $$;', sql.indexOf('function public.' + fn + '(')));
    assert.ok(body.includes('perform public.airvalet_portal_require_ops();'), fn + ' requires an ops role (TV_ONLY refused)');
  }
  assert.ok(!/phone|birth|pnr/i.test(sql.slice(sql.indexOf('create table'), sql.indexOf('create index'))), 'name only');
  assert.match(sql, /TRAVELER_PICKUP_ID_REQUIRED/);
  assert.match(sql, /interval '30 days'/);
  assert.match(sql, /current_user not in \('authenticated', 'anon'\)/);
  assert.match(sql, /cron\.schedule\('airvalet-car-travelers-purge'/);
  assert.ok(!/party_id|HMAC|grp/i.test(sql.replace(/--[^\n]*/g, '')), 'phase 2/3 not included');
  // rollback puts 20261104's stamp back word for word
  const orig = read('migrations/20261104_airvalet_pickup_authorization.sql');
  const stamp = s => s.slice(s.indexOf('create or replace function public.airvalet_pickup_stamp()'), s.indexOf('revoke all on function public.airvalet_pickup_stamp()'));
  assert.equal(stamp(rb), stamp(orig));
  assert.match(rb, /released_to_kind in \('GUEST', 'AUTHORIZED'\)\)/);
  assert.match(rb, /drop table if exists public\.airvalet_car_travelers;/);
});

test('#8 check-in wiring: chips on the first screen (Kiosk guest step), saved after the ticket, offline queued', () => {
  assert.ok(html.includes(`'<div class="ci2-trv" id="ci2Trv" hidden></div>'`));
  assert.ok(html.includes(`tag(ci2El('ci2Trv'),'guest');`));
  assert.ok(html.includes(`ci2Sec('ci2STrv', 'Traveling with', 'No one'`));
  assert.ok(html.includes('ci2TrvRender(); if (_ci.trv && _ci.trv.length) ci2TrvPersist();'));
  assert.ok(html.includes('trvAdoptSynced(rec.offline_sync_id, result.id);'));
  assert.ok(html.includes("vpRpc('airvalet_car_travelers_add', { p_passenger_id: r.id, p_name: trvNorm(m.manifest_name), p_source: 'MANIFEST_FAMILY' })"));
  // never required: Next / consent / Print do not look at it
  for (const f of ['function kioskNeSyncNext(', 'function ci2Need(']) assert.ok(!/trv/i.test(between(f, '\n}\n')), f);
});

test('Tesla key (owner 12/09): first item of the notes, set / change / clear keeps the rest, prints on the tag', () => {
  const src = between('var TESLA_KEYS', 'function ci2RenderTesla(');
  const c = {}; vm.createContext(c); vm.runInContext(src, c);
  assert.equal(c.teslaObsSet('', 'ON MAKERS IPHONE'), 'TESLA KEY: ON MAKERS IPHONE');
  assert.equal(c.teslaObsSet('APPROX DATE', 'CARD WITH US'), 'TESLA KEY: CARD WITH US · APPROX DATE');
  assert.equal(c.teslaObsSet('TESLA KEY: CARD WITH US · APPROX DATE', 'ON MAKERS IPHONE'), 'TESLA KEY: ON MAKERS IPHONE · APPROX DATE');
  assert.equal(c.teslaObsSet('TESLA KEY: CARD WITH US · APPROX DATE', ''), 'APPROX DATE');
  assert.equal(c.teslaKeyOf('TESLA KEY: GUEST HAS IT'), 'GUEST HAS IT');
  assert.equal(c.teslaKeyOf('NOTHING'), '');
  assert.match(html, /\/\\bTESLA\\b\/i\.test\(String\(r\.car\|\|''\)\) \? dxTeslaHtml\(r\)/);
  const u = { console }; vm.createContext(u); vm.runInContext(utils, u);
  const rows = u.tagObsRows({ obs: 'TESLA KEY: ON MAKERS IPHONE' }, 40, 3, (t) => ({ t }), (t) => ({ t }), 26);
  assert.match(rows.map(r => r.L.map(s => s.t).join('')).join(' '), /TESLA KEY: ON MAKERS IPHONE/);
});
