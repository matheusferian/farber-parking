// node --test tests/v281-arrivals.test.mjs
// v281 (owner 2026-12-09) + critic fixes: arrival reminders — one card per Makers flight: Ready from ~2 h before,
// Welcome Back from ~15 min before only for cars already Ready / Customs confirmed, only when the satellite or radar
// sees the plane (schedule alone = "Plane is landing" tap first). Never sends by itself. Fictitious names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('index.html'), utils = read('utils.js'), sw = read('service-worker.js');
const between = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, `block ${a}`); return html.slice(i, j); };

function ctx({ legs, st = {}, phoneBlock = {}, native = {}, arrMs = null, data = [] }) {
  const c = { console, Date, Promise, navigator: { onLine: true }, document: { body: { classList: { contains: () => false } } } };
  vm.createContext(c);
  vm.runInContext(utils, c);
  vm.runInContext(between('// ── Arrival reminders on the iPhone', 'function arrList('), c);
  c._tv = { makers: {} };
  c.tv4InboundLegs = () => legs;
  c.tv4TodayMs = () => arrMs;
  c.isDayTripRow = r => !!r.dayTrip;
  c.smsTextBlock = r => phoneBlock[r.id] || null;
  c.smsRouteFor = id => native[id] ? 'native' : 'server';
  c.escapeHTML = s => String(s);
  c.data = data;
  c._arr.st = st;
  return c;
}
const today = (() => { const d = new Date(); return (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); })();
const car = (id, o = {}) => Object.assign({ id, name: 'FAKERSON ' + id, ticket: '1209-' + id, status: 'PENDING', ret: today, return_operator: 'MAKERS', phone: '+1305555010' + id }, o);
const leg = (guests, st, o = {}) => Object.assign({ flight: '512', reg: 'N1AB', tail: 'AB', place: 'Bimini', code: 'BIM', ascend: false, o: { arrival_time: '14:00' }, st, guests }, o);
const sat = (eta) => ({ k: 'live', eta, src: 'sat' });
const R = { ready: true }, N = { ready: false };

test('Ready: one card per flight from 2 h before, Hangar 19 not Ready + arranged Customs not confirmed', () => {
  const g = [car(1), car(2), car(3, { delivery_at_customs: true }), car(4)];
  const it = ctx({ legs: [leg(g, sat(110))], st: { 1: N, 2: R, 3: { customs_confirmed: false }, 4: { ready: false, lockbox_authorized: true } } }).arrItems();
  assert.equal(it.length, 1);
  assert.deepEqual(it[0].notReady.map(r => r.id), [1]);
  assert.deepEqual(it[0].cusOpen.map(r => r.id), [3]);
  assert.equal(it[0].wb.length, 0);
});

test('Nothing > 2 h before, nothing for Ascend legs, Ascend / Other guests, delivered, other day, day trip, unknown state', () => {
  assert.equal(ctx({ legs: [leg([car(1)], sat(130))], st: { 1: N } }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg([car(1)], sat(60), { ascend: true })], st: { 1: N } }).arrItems().length, 0);
  const g = [car(1, { return_operator: 'ASCEND' }), car(2, { return_operator: 'OTHER' }), car(3, { status: 'DELIVERED' }), car(4, { ret: '1/1/2020' }), car(5, { dayTrip: true }), car(6)];
  assert.equal(ctx({ legs: [leg(g, sat(60))], st: { 1: N, 2: N, 3: N, 4: N, 5: N } }).arrItems().length, 0);
});

test('Welcome Back only for cars already Ready (or Customs confirmed); never lockbox, sent, STOP, no phone, pending Customs', () => {
  const g = [car(1), car(2), car(3, { delivery_at_customs: true }), car(4, { delivery_at_customs: true }), car(5), car(6, { welcome_back_sent_at: 'x' }), car(7), car(8, { phone: '' }), car(9, { customs_exception_requested_at: 'x' })];
  const st = { 1: R, 2: N, 3: { customs_confirmed: true }, 4: { customs_confirmed: false }, 5: { ready: true, lockbox_authorized: true }, 6: R, 7: R, 8: R, 9: R };
  const it = ctx({ legs: [leg(g, sat(15))], st, phoneBlock: { 7: { code: 'STOP' } } }).arrItems()[0];
  assert.deepEqual(it.wb.map(r => r.id), [1, 3]);
  assert.deepEqual(it.notReady.map(r => r.id), [2]);
  assert.equal(it.wbLocked, false);
  assert.equal(ctx({ legs: [leg(g, sat(16))], st }).arrItems()[0].wb.length, 0);
});

test('Schedule only (satellite missed it): Welcome Back stays locked until "Plane is landing"', () => {
  const c = ctx({ legs: [leg([car(1)], { k: 'way', eta: 10 })], st: { 1: R }, arrMs: Date.now() + 10 * 60000 });
  let it = c.arrItems()[0];
  assert.equal(it.src, 'sched'); assert.equal(it.wb.length, 1); assert.equal(it.wbLocked, true);
  c._arr.seen['512|N1AB'] = Date.now();
  it = c.arrItems()[0]; assert.equal(it.wbLocked, false);
});

test('A flight that never landed does not stay "landing now" forever; landed stays 90 min for a pending Welcome Back', () => {
  assert.equal(ctx({ legs: [leg([car(1)], { k: 'due' })], st: { 1: R }, arrMs: Date.now() - 200 * 60000 }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg([car(1)], { k: 'landed', mins: 80, src: 'sat' })], st: { 1: R } }).arrItems().length, 1);
  assert.equal(ctx({ legs: [leg([car(1)], { k: 'landed', mins: 95, src: 'sat' })], st: { 1: R } }).arrItems().length, 0);
});

test('Back today with no flight linked is listed (never silent); Later hides one flight', () => {
  const c = ctx({ legs: [leg([car(1)], sat(60))], st: { 1: N }, data: [car(1), car(2)] });
  c.arrItems();
  assert.deepEqual(c._arr.loose.map(r => r.id), [2]);
  c._arr.snooze['512|N1AB'] = Date.now() + 600000;
  assert.equal(c.arrItems().length, 0);
});

test('Card badge follows the reminder when the flight is known', () => {
  const c = ctx({ legs: [leg([car(1), car(2)], sat(10))], st: { 1: R, 2: N } });
  c._arr.items = c.arrItems();
  assert.equal(c.arrWbDue(1), true); assert.equal(c.arrWbDue(2), false); assert.equal(c.arrWbDue(99), null);
  const c2 = ctx({ legs: [leg([car(1)], { k: 'way', eta: 10 })], st: { 1: R }, arrMs: Date.now() + 10 * 60000 });
  c2._arr.items = c2.arrItems();
  assert.equal(c2.arrWbDue(1), false);   // locked strip = no SEND NOW badge either
  assert.match(html, /var urgent=due!==null\?due:/);
});

test('Never sends by itself; batch preview shows each place text + masked phone; family = same phone AND same place', () => {
  const blk = between('// ── Arrival reminders on the iPhone', '\nasync function arrSendWb(');
  assert.doesNotMatch(blk, /sendServerSms|sendPassengerSms|sendWelcomeBackSms\(\w+\[\w+\]\.id, *\{/);
  const send = between('async function arrSendWb(', 'async function fetchTvMakersBoard(');
  assert.match(send, /if \(!confirm\(/);
  assert.match(send, /buildCustomsWelcomeSms/);
  assert.match(send, /arrMask\(r\.phone\)/);
  assert.match(send, /pickupLocation\(r\); \};/);
  assert.match(send, /it\.wbLocked\) return;/);
  assert.match(html, /if \(opt\.previewed\) sendOpts\._previewed = true;/);
});

test('TV panel: never "IN THE AIR" when nothing flies; a plane on the island says NOT LEFT YET', () => {
  assert.match(html, /'COMING LATER &middot; NOT LEFT YET'/);
  assert.match(html, /tv4-wait">NOT LEFT YET</);
  assert.doesNotMatch(html, /<b>IN THE AIR &middot; TO FXE<\/b><\/div>'/);
  assert.match(html, /tv4-wait">NOT SEEN YET</);
  assert.doesNotMatch(html, />ON THE WAY</);
  assert.match(html, /fly = all\.some\(function\(L\)\{ return L\.st\.k === 'live'; \}\)/);
});

test('v286 cache bump + keep_links on', () => { assert.match(sw, /CACHE_VERSION = 'v286'/); assert.match(html, /keep_links: true/); });

test('v282 No date (owner 12/09, flight cancelled): Status NO DATE clears the date, clearing the date sets NO DATE, Return tappable', () => {
  const sv = html.slice(html.indexOf('async function saveEdits('), html.indexOf('async function saveEdits(') + 1600);
  assert.match(sv, /_editChanges\.status==='NO DATE' && \(_editChanges\.ret===undefined \? String\(r\.ret\|\|''\)\.trim\(\) : String\(_editChanges\.ret\|\|''\)\.trim\(\)\)\) _editChanges\.ret='';/);
  assert.match(sv, /_editChanges\.ret==='' && _editChanges\.status===undefined && r\.status==='PENDING'\) _editChanges\.status='NO DATE';/);
  assert.ok(sv.indexOf("_editChanges.ret=''") < sv.indexOf('var retChanged'));
  assert.match(html, /:\(active&&!r\.isOfflinePending\s*\?'<div class="dx-meta dx-meta-tap">/);
  assert.match(html, /'Set to No date on the car card'/);
  assert.match(html, /class="arr-name" onclick="showDet\(/);
});

// Runs the real dxQuickRet with stubs (critic v282: the tests must execute the paths, not only read the text).
function qr({ r, rpcRow, sbFail = 0 }) {
  const calls = { rpc: [], sb: [], msg: [], print: 0, reason: 0 };
  const c = { console, Date, Promise, setTimeout: (f) => f(), data: [r], OFFLINE_PENDING_SYNC_MSG: 'x' };
  vm.createContext(c);
  const i = html.indexOf('async function dxQuickRet('), j = html.indexOf('// Opens one section of the car card', i);
  vm.runInContext(html.slice(i, j), c);
  c.tsToDateInput = v => v ? '2026-12-09' : '';
  c.d2us = iso => '12/10/2026';
  c.ci2Nice = x => x;
  c.dxSheetClose = () => {}; c.render = () => {}; c.showDet = () => {}; c.loading = () => {};
  c.showMsg = (m, e) => calls.msg.push([m, !!e]);
  c.isActiveValetPassenger = () => true;
  c.showReturnDatePrintPrompt = () => { calls.print++; };
  c.changePassengerReturnDate = async (id, d, reason) => { calls.rpc.push([d, reason]); return [Object.assign({}, r, rpcRow)]; };
  c.requestReturnDateChangeReason = async (ctx, fn) => { calls.reason++; return fn('typed reason'); };
  let fails = sbFail;
  c.sbUpdate = async (id, u) => { calls.sb.push(u); if (fails > 0) { fails--; throw new Error('net'); } };
  return { c, calls };
}
const old = { id: 7, name: 'TESTA', ticket: '1206-9', status: 'PENDING', ret: '12/9/2026', checkin_date: '2026-12-06T10:00:00Z' };

test('v282 run: No date on an old car = RPC clears the date with its reason, then status NO DATE', async () => {
  const { c, calls } = qr({ r: Object.assign({}, old), rpcRow: { ret: '', status: 'PENDING' } });
  await c.dxQuickRet(7, '');
  assert.equal(JSON.stringify(calls.rpc), JSON.stringify([['', 'Set to No date on the car card']]));
  assert.equal(JSON.stringify(calls.sb), JSON.stringify([{ status: 'NO DATE' }]));
  assert.equal(c.data[0].status, 'NO DATE'); assert.equal(c.data[0].ret, '');
});

test('v282 run: status save failing twice says so (never "not saved" when the date is already cleared); tapping again fixes it', async () => {
  const r = Object.assign({}, old);
  const a = qr({ r, rpcRow: { ret: '', status: 'PENDING' }, sbFail: 2 });
  await a.c.dxQuickRet(7, '');
  assert.match(a.calls.msg.at(-1)[0], /cleared, but the status is still PENDING/);
  const b = qr({ r, rpcRow: {} });
  await b.c.dxQuickRet(7, '');
  assert.equal(b.calls.rpc.length, 0); assert.equal(JSON.stringify(b.calls.sb), JSON.stringify([{ status: 'NO DATE' }]));
});

test('v282 run: a real date on an old car asks the reason (audit) and offers the reprint; delivered/archived are blocked', async () => {
  const { c, calls } = qr({ r: Object.assign({}, old, { status: 'NO DATE', ret: '' }), rpcRow: { ret: '12/10/2026', status: 'PENDING' } });
  await c.dxQuickRet(7, '2026-12-10');
  assert.equal(calls.reason, 1); assert.equal(calls.rpc[0][1], 'typed reason'); assert.equal(calls.print, 1);
  const d = qr({ r: Object.assign({}, old, { status: 'DELIVERED' }), rpcRow: {} });
  await d.c.dxQuickRet(7, '');
  assert.equal(d.calls.rpc.length, 0); assert.match(d.calls.msg[0][0], /reopen it first/);
});

test('v282 card area (owner 12/09 "fica escondido"): Hangar + Return one tap on every active car; Edit info; status shown, Change keeps the manual select', () => {
  const sd = html.slice(html.indexOf('function showDet(id){'), html.indexOf('function showDet(id){') + 30000);
  assert.match(sd, /dx-meta dx-meta-tap"><button type="button" class="dx-hg dx-tap" onclick="dxPickHangar\(/);
  assert.match(sd, /class="dx-ret dx-tap" onclick="dxPickRet\('\+r\.id\+'\)"><small>Return<\/small> <b style="'\+retCDark/);
  assert.match(sd, /sec\('dxEd',\(active&&!r\.isOfflinePending\)\?'Edit info':'Details','Edit',/);
  assert.match(sd, /class="di dx-retcell" onclick="dxPickRet\(/);
  assert.match(sd, /makeEditable\(this\.closest\(\\'\.di\\'\),\\'status\\'\)">Change<\/button>/);
  // delivered/archived keep the old editable Return (reopen flow)
  assert.match(sd, /'<div class="di editable" data-field="ret" data-raw=/);
});

test('v282 critic P2: status Change starts on the real status and an unchanged value queues nothing', () => {
  assert.match(html, /class="di dx-stcell" data-field="status" data-raw="'\+escapeHTML\(r\.status\|\|''\)\+'"/);
  assert.match(html, /\(rawVal\|\|cur\)===v\?' selected':''/);
  assert.match(html, /if\(field==='status'&&rawVal&&el\.value===rawVal\)\{ delete _editChanges\.status; return; \}/);
  assert.match(html, /if\(field==='status'&&_raw&&val===_raw\)\{ delete _editChanges\.status;/);
});

test('v284: Mark Ready moves the car to HANGAR 19 before marking it Ready (owner 12/09: TV still showed H16/H18)', () => {
  const f = html.slice(html.indexOf('async function arrMarkReady('), html.indexOf('async function arrConfirmCustoms('));
  assert.match(f, /if \(String\(r\.loc \|\| ''\)\.toUpperCase\(\) !== 'HANGAR 19'\) await moveHangarCore\(r, 'HANGAR 19', 'Arrival reminder — brought to Hangar 19'\);/);
  assert.ok(f.indexOf('moveHangarCore(') < f.indexOf("p_field: 'ready'"));
  assert.match(f, /render\(\); arrRender\(false\);/);
});

test('v286: Welcome Back previews = server templates (1 segment each)', () => {
  const tpl = require_tpl();
  for (const [fn, body] of [['buildWelcomeBackSms', "Makers Air Valet: Welcome back! After Customs, stay with your pilots and return to Hangar 19. Your car is ready. Please don\\'t exit through the Customs terminal."]]) {
    assert.ok(html.includes("return '" + body + "'"), fn);
  }
  assert.ok(tpl.includes("stay with your pilots and return to Hangar 19. Your car is ready. Please don't exit through the Customs terminal."));
  assert.match(html, /An Ascend team member will hand you your key when you arrive\.'; {3}\/\/ = server CUSTOMS_WELCOME/);
  assert.match(html, /so our valet team can assist you with your key\.'; {3}\/\/ = server CUSTOMS_EXCEPTION/);
});
function require_tpl(){ return readFileSync(new URL('../supabase/functions/_shared/sms/templates.ts', import.meta.url), 'utf8'); }
