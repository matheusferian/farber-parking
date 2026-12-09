// node --test tests/v281-arrivals.test.mjs
// v281 (owner 2026-12-09): arrival reminders — Mark Ready ~2 h before a Makers leg lands, Welcome Back ~15 min
// before. Never sends by itself. Fictitious names only (FAKERSON, EXEMPLO, TESTA).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('index.html'), utils = read('utils.js'), sw = read('service-worker.js');
const between = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, `block ${a}`); return html.slice(i, j); };

function ctx({ legs, st = {}, phoneBlock = {}, native = {} }) {
  const c = { console, Date, Promise, navigator: { onLine: true } };
  vm.createContext(c);
  vm.runInContext(utils, c);
  vm.runInContext(between('// ── Arrival reminders on the iPhone', 'async function arrMarkReady('), c);
  c._tv = { makers: {} };
  c.tv4InboundLegs = () => legs;
  c.tv4TodayMs = () => null;
  c.isDayTripRow = r => !!r.dayTrip;
  c.smsTextBlock = r => phoneBlock[r.id] || null;
  c.smsRouteFor = id => native[id] ? 'native' : 'server';
  c.escapeHTML = s => String(s);
  c._arr.st = st;
  return c;
}
const today = (() => { const d = new Date(); return (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); })();
const car = (id, o = {}) => Object.assign({ id, name: 'FAKERSON ' + id, ticket: '1209-' + id, status: 'PENDING', ret: today, return_operator: 'MAKERS', phone: '+1305555010' + id }, o);
const leg = (guests, stObj, o = {}) => Object.assign({ flight: '512', reg: 'N1AB', tail: 'AB', place: 'Bimini', code: 'BIM', ascend: false, o: { arrival_time: '14:00' }, st: stObj, guests }, o);

test('pd() reads the test date format', () => {
  const c = ctx({ legs: [] });
  assert.ok(c.sd(c.pd(today), new Date()));
});

test('Ready: listed from 2 h before landing, only Hangar 19 cars not Ready', () => {
  const g = [car(1), car(2), car(3, { delivery_at_customs: true }), car(4)];
  const c = ctx({ legs: [leg(g, { k: 'way', eta: 110 })], st: { 1: { ready: false }, 2: { ready: true }, 3: { customs_confirmed: false }, 4: { ready: false, lockbox_authorized: true } } });
  const it = c.arrItems();
  assert.equal(it.length, 1);
  assert.deepEqual(it[0].h19.map(r => r.id), [1]);
  assert.deepEqual(it[0].cus.map(r => r.id), [3]);
});

test('Ready: nothing more than 2 h before, nothing for Ascend legs or Ascend / Other guests', () => {
  const g = [car(1)];
  assert.equal(ctx({ legs: [leg(g, { k: 'sched' }, { o: { arrival_time: '23:59' } })], st: { 1: { ready: false } } }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg(g, { k: 'way', eta: 130 })], st: { 1: { ready: false } } }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg(g, { k: 'way', eta: 60 }, { ascend: true })], st: { 1: { ready: false } } }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg([car(1, { return_operator: 'ASCEND' }), car(2, { return_operator: 'OTHER' })], { k: 'way', eta: 60 })], st: { 1: {}, 2: {} } }).arrItems().length, 0);
});

test('No false reminders: delivered, other return day, day trip, unknown pass state, pending Customs request', () => {
  const g = [car(1, { status: 'DELIVERED' }), car(2, { ret: '1/1/2020' }), car(3, { dayTrip: true }), car(4), car(5, { customs_exception_requested_at: '2026-12-09T10:00:00Z' })];
  const it = ctx({ legs: [leg(g, { k: 'way', eta: 60 })], st: { 1: { ready: false }, 2: { ready: false }, 3: { ready: false }, 5: { ready: false } } }).arrItems();
  assert.equal(it.length, 0);
});

test('Welcome Back: only from 15 min before landing until 60 min after; skips sent, Customs delivery, no phone, STOP', () => {
  const g = [car(1), car(2, { welcome_back_sent_at: '2026-12-09T14:00:00Z' }), car(3, { delivery_type: 'CUSTOMS' }), car(4, { phone: '' }), car(5)];
  const st = { 1: { ready: true }, 2: { ready: true }, 3: { ready: true }, 4: { ready: true }, 5: { ready: true } };
  assert.equal(ctx({ legs: [leg(g, { k: 'live', eta: 16 })], st }).arrItems().filter(x => x.kind === 'wb').length, 0);
  const wb = ctx({ legs: [leg(g, { k: 'live', eta: 15 })], st, phoneBlock: { 5: { code: 'STOP' } } }).arrItems().filter(x => x.kind === 'wb');
  assert.equal(wb.length, 1);
  assert.deepEqual(wb[0].wb.map(r => r.id), [1]);
  assert.equal(ctx({ legs: [leg(g, { k: 'landed', mins: 61 })], st }).arrItems().length, 0);
  assert.equal(ctx({ legs: [leg(g, { k: 'landed', mins: 30 })], st }).arrItems().filter(x => x.kind === 'wb').length, 1);
});

test('Later hides that flight step for 10 min', () => {
  const c = ctx({ legs: [leg([car(1)], { k: 'way', eta: 60 })], st: { 1: { ready: false } } });
  assert.equal(c.arrItems().length, 1);
  c._arr.snooze['r|512|N1AB'] = Date.now() + 600000;
  assert.equal(c.arrItems().length, 0);
});

test('Never sends by itself: the strip only renders; sends happen in arrSendWb after a confirm, family phone = one text', () => {
  const blk = between('// ── Arrival reminders on the iPhone', '\nasync function arrSendWb(');
  assert.doesNotMatch(blk, /sendServerSms|sendPassengerSms|sendWelcomeBackSms\(\w+\.id, *\{/);
  const send = html.slice(html.indexOf('async function arrSendWb('), html.indexOf('async function arrSendWb(') + 2500);
  assert.match(send, /if \(!confirm\(/);
  assert.match(send, /byPhone\[p\]/);
  assert.match(html, /if \(opt\.previewed\) sendOpts\._previewed = true;/);
});

test('v281 cache bump', () => { assert.match(sw, /CACHE_VERSION = 'v281'/); });
