// node --test tests/arr-send-wb-reason.test.mjs
// Owner 12/11 (1203-9): the arrival card said "Welcome Back sent to 0 of 1 — check the others." with no reason,
// and nothing reached airvalet_sms_messages. Runs the REAL arrSendWb → sendWelcomeBackSms → sendPassengerSms →
// sendServerSms chain with stubs at the edges (network, confirm, banner, log). Fictitious names and numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('index.html'), utils = read('utils.js');
const between = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, `block ${a}`); return html.slice(i, j); };
const line = a => { const i = html.indexOf(a); assert.ok(i >= 0, a); return html.slice(i, html.indexOf('\n', i)); };

const car = (id, o = {}) => Object.assign({ id, name: 'FAKERSON ' + id, ticket: '1209-' + id, status: 'PENDING', loc: 'HANGAR 19',
  return_operator: 'MAKERS', phone: '+1305555010' + id }, o);

// server: (body) => answer of send-sms, or throws {status} like smsApi does on a non-2xx / network error.
function run({ cars, server, block = {}, reloadDuringSend = false, reloadBeforeTap = false, onLine = true }) {
  const out = { msg: [], log: [], updates: [], calls: [], blockSheet: [], fallback: [] };
  const msgEl = { style: {} };
  const c = {
    console, Date, Promise, JSON, String, Object, Array, Math,
    setTimeout: () => 0, clearTimeout: () => {}, _msgTimer: null,
    navigator: { onLine },
    document: { getElementById: id => (id === 'msg' ? msgEl : null) },
    confirm: () => true,
    SMS_PROVIDER: 'twilio', SMS_PROVIDER_NAME: 'twilio',
    SMS_MESSAGE_TYPES: { HANGAR19_WELCOME_BACK: 'HANGAR19_WELCOME_BACK', CUSTOMS_WELCOME_MAKERS: 'CUSTOMS_WELCOME_MAKERS' },
    OFFLINE_PENDING_SYNC_MSG: 'pending sync',
  };
  vm.createContext(c);
  vm.runInContext(utils, c);
  for (const src of [
    between('var SMS_SERVER_TYPES = {', 'var SMS_CONSENT_VERSION'),
    between('var SMS_BLOCK_TEXT = {', '// ── AirValet texting by DEVICE'),
    between('var SMS_NATIVE_FALLBACK = {', 'var _smsFallbackPending'),
    line('function smsBlockText(code)'),
    line('function paxById(id)'),
    between('async function sendPassengerSms(', '// iPhone Messages composer'),
    between('async function sendServerSms(', '// Check-in only: records'),
    between('async function sendWelcomeBackSms(', 'function undoWelcomeBackSms('),
    between('async function arrSendWb(', 'async function fetchTvMakersBoard('),
  ]) vm.runInContext(src, c);
  vm.runInContext('var data = []; var _arr = { items: [], sending: false };', c);
  c.data = cars.map(r => Object.assign({}, r));
  c.SMS_PROVIDER = 'twilio';
  c.isServerSms = () => true;
  c.smsRouteFor = () => 'server';
  c.validatePhoneForSend = p => ({ valid: !!p });
  c.smsTextBlock = r => block[r.id] || null;
  c.smsBlockOpen = (r, b) => out.blockSheet.push([r.id, b.code]);
  c.openSmsFallback = (o, code) => out.fallback.push([o.passengerId, code]);
  c.serverPreviewConfirm = async () => { throw new Error('preview must be skipped (already previewed on the card)'); };
  c.loadInbox = () => {}; c.openInboxThread = () => {}; c.renderDay = () => {};
  c.buildWelcomeBackSms = () => 'Makers Air Valet: Welcome back!'; c.buildCustomsWelcomeSms = () => 'Makers Air Valet: Customs';
  c.formatVehicleLine = () => 'CAR'; c.arrMask = p => '•••' + String(p).slice(-4);
  c.smsStaffName = () => 'tester'; c.smsEnsureStaff = async () => null; c.smsDeviceKey = () => 'k'.repeat(43); c.sbHeaders = () => ({});
  c.smsApi = async (path, opts) => {
    const body = JSON.parse(opts.body); out.calls.push(body);
    if (reloadDuringSend) c.data = c.data.map(r => Object.assign({}, r));   // realtime reload after Ready: new row objects
    return server(body);
  };
  c.sbUpdate = async (id, patch) => { out.updates.push([id, patch]); };
  c.sbLog = (action, name, ticket, loc, detail, meta) => { out.log.push({ action, ticket, detail, meta }); return Promise.resolve(true); };
  c.showMsg = (m, err) => out.msg.push([m, !!err]);
  const wb = c.data.map(r => r);   // the card's rows, picked before the tap
  c._arr.items = [{ k: 'f1', wb, wbLocked: false }];
  if (reloadBeforeTap) c.data = c.data.map(r => Object.assign({}, r));   // reload landed after the card was drawn
  return { c, out, go: () => c.arrSendWb(0) };
}
const ok = () => ({ ok: true, status: 'sent', sid: 'SMx' });
const last = out => out.msg[out.msg.length - 1];

test('Blocked by the passenger (chose no texts): no server call, banner says why, failure logged', async () => {
  const { out, go } = run({ cars: [car(1)], server: ok, block: { 1: { code: 'NO_TEXTS', label: 'chose no texts', text: 'x' } } });
  await go();
  assert.equal(out.calls.length, 0);
  assert.deepEqual(out.blockSheet, [[1, 'NO_TEXTS']]);
  assert.deepEqual(last(out), ['Welcome Back sent to 0 of 1. Not sent — FAKERSON 1 #1209-1: the passenger chose no texts', true]);
  assert.equal(out.log.length, 1);
  assert.equal(out.log[0].action, 'SMS');
  assert.equal(out.log[0].meta.passenger_id, 1);
  assert.equal(out.log[0].meta.field_name, 'welcome_back_error');
  assert.equal(out.log[0].meta.new_value, 'NO_TEXTS');
  assert.match(out.log[0].detail, /^Welcome Back NOT sent \(arrival card\): the passenger chose no texts \[NO_TEXTS · status blocked_by_passenger/);
});

test('Server refusal (rate limit): banner and log carry the server code', async () => {
  const { out, go } = run({ cars: [car(1)], server: () => ({ ok: false, status: 'blocked', error: { code: 'RATE_LIMIT_HOUR', message: 'not sent' } }) });
  await go();
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].message_type, 'VEHICLE_READY');
  assert.deepEqual(last(out), ['Welcome Back sent to 0 of 1. Not sent — FAKERSON 1 #1209-1: too many texts to this number in the last hour', true]);
  assert.match(out.log[0].detail, /\[RATE_LIMIT_HOUR · status blocked · not sent · AirValet texting\]$/);
  assert.equal(out.updates.length, 0);   // nothing marked sent
});

test('Server refusal that offers iPhone Messages (device rate limit): says so', async () => {
  const { out, go } = run({ cars: [car(1)], server: () => ({ ok: false, status: 'blocked', error: { code: 'DEVICE_RATE_LIMIT' } }) });
  await go();
  assert.deepEqual(out.fallback, [[1, 'DEVICE_RATE_LIMIT']]);
  assert.match(last(out)[0], /: too many texts from this device in the last hour — iPhone Messages offered$/);
});

test('Request never reached send-sms (no connection / session expired / gateway): the 1203-9 case now has a reason', async () => {
  for (const [err, why, code] of [
    [Object.assign(new TypeError('Load failed'), {}), 'no connection to AirValet — try again (it will not be sent twice)', 'NETWORK'],
    [Object.assign(new Error('Invalid JWT'), { status: 401 }), 'session expired — sign in again (HTTP 401)', 'UNAUTHENTICATED'],
    [Object.assign(new Error('HTTP 503'), { status: 503 }), 'no connection to AirValet — try again (it will not be sent twice) (HTTP 503)', 'NETWORK'],
  ]) {
    const { out, go } = run({ cars: [car(1)], server: () => { throw err; } });
    await go();
    assert.deepEqual(last(out), ['Welcome Back sent to 0 of 1. Not sent — FAKERSON 1 #1209-1: ' + why, true], code);
    assert.equal(out.log[0].meta.new_value, code);
  }
});

test('Phone offline before the tap: unchanged rule, nothing sent', async () => {
  const off = run({ cars: [car(1)], server: ok, onLine: false });
  await off.go();
  assert.equal(off.out.calls.length, 0);
  assert.deepEqual(last(off.out), ['No internet — try again when the phone is online.', true]);
});

test('Success after Ready (rows reloaded after the card was drawn): counts 1 of 1 — the old code said "0 of 1"', async () => {
  const { out, go } = run({ cars: [car(1)], server: ok, reloadBeforeTap: true });
  await go();
  assert.deepEqual(last(out), ['✓ Welcome Back sent (1).', false]);
  assert.equal(out.log.length, 0);
  assert.equal(out.updates.length, 1);
  assert.equal(out.updates[0][0], 1);
  assert.ok(out.updates[0][1].welcome_back_sent_at);
});

test('Two cars, rows reloaded while the first is being sent: 2 of 2 — the old code said "1 of 2"', async () => {
  const { out, go } = run({ cars: [car(1), car(2)], server: ok, reloadDuringSend: true });
  await go();
  assert.equal(out.calls.length, 2);
  assert.deepEqual(last(out), ['✓ Welcome Back sent (2).', false]);
  assert.equal(out.log.length, 0);
});

test('Family (same phone, same place) + reload: one text, the second ticket is still marked', async () => {
  const { out, go, c } = run({ cars: [car(1), car(2, { phone: '+13055550101' })], server: ok, reloadDuringSend: true });
  await go();
  assert.equal(out.calls.length, 1);
  assert.deepEqual(last(out), ['✓ Welcome Back sent (1).', false]);
  assert.deepEqual(out.updates.map(u => u[0]), [1, 2]);
  assert.ok(c.paxById(2).welcome_back_sent_at);
  assert.equal(out.log.filter(l => l.action === 'EDITED').length, 1);
});

test('Two cars: one sent, one refused — banner names only the refused one', async () => {
  const { out, go } = run({ cars: [car(1), car(2)], server: b => b.passenger_id === 2 ? { ok: false, status: 'blocked', error: { code: 'OPTED_OUT' } } : ok() });
  await go();
  assert.deepEqual(last(out), ['Welcome Back sent to 1 of 2. Not sent — FAKERSON 2 #1209-2: the passenger replied STOP — texts are blocked until they reply START', true]);
  assert.equal(out.log.length, 1);
  assert.equal(out.log[0].ticket, '1209-2');
});

test('Customs request pending (decided between the card and the tap): reason shown', async () => {
  const { out, go, c } = run({ cars: [car(1)], server: ok });
  c.data[0].customs_exception_requested_at = '2026-12-11T20:00:00Z';
  await go();
  assert.equal(out.calls.length, 0);
  assert.deepEqual(last(out), ['Welcome Back sent to 0 of 1. Not sent — FAKERSON 1 #1209-1: decide the pending Customs request first', true]);
});

test('Old banner text is gone; the other Welcome Back buttons keep working (result ignored)', () => {
  assert.doesNotMatch(html, /— check the others\./);
  assert.match(html, /onclick="event\.stopPropagation\(\);sendWelcomeBackSms\('\+r\.id\+'\)">Welcome Back<\/button>/);
  assert.match(html, /onclick="sendWelcomeBackSms\(' \+ r\.id \+ '\)">Text /);
});
