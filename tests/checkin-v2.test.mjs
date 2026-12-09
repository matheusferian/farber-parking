// node --test tests/checkin-v2.test.mjs
// v2-C check-in: Makers name search (any part of the name, no accents, 1 typo), same name on two flights,
// gone after take-off, 36 h window, past guest + Makers = one suggestion, pre-check-in list, AM/PM question,
// return date never filled by itself. Fictitious names only (repo is public, BRIEF rule 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { console };
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../utils.js', import.meta.url), 'utf8'), ctx);
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// "now" = 9 PM today (local), so tomorrow 6:45 AM is inside 36 h.
const NOW = (() => { const d = new Date(); d.setHours(21, 0, 0, 0); return d.getTime(); })();
const H = 3600e3;
const RAW = [
  { name: 'ALICE EXEMPLO', flight: '701', tail: 'WM', dest: 'MHH', d: 1, time: '06:45' },
  { name: "JOSÉ D'AMOSTRA", flight: '310', tail: 'DD', dest: 'ELH', d: 0, time: '22:00' },
  { name: 'BRUNO FICTICIO-SOUZA', flight: '310', tail: 'DD', dest: 'ELH', d: 0, time: '22:00' },
  { name: 'WILLIAM TESTWELL', flight: '905', tail: 'RV', dest: 'TCB', d: 1, time: '09:30' },
  { name: 'MARY KATE MOCKSON', flight: '905', tail: 'RV', dest: 'TCB', d: 1, time: '09:30' },
  { name: 'JOHN PAUL FAKERSON', flight: '701', tail: 'WM', dest: 'MHH', d: 1, time: '06:45' },
  { name: 'JOHN FAKERSON', flight: '702', tail: 'JR', dest: 'TYM', d: 1, time: '17:30' },
  { name: 'CARLA LEFTEARLY', flight: '120', tail: 'CH', dest: 'MHH', d: 0, time: '20:00' },          // left 1 h ago
  { name: 'PEDRO AMOSTRAL', flight: '121', tail: 'CH', dest: 'MHH', d: 0, time: '20:45' },           // left 15 min ago (still shown, D63: 30 min)
];
const rows = ctx.mkRowsFrom(RAW, NOW);
const names = (q, r = rows) => Array.from(ctx.mkSearch(r, q, NOW), (x) => x.row.name);

test('T1 first name or last name alone finds the passenger', () => {
  assert.deepEqual(names('EXEMPLO'), ['ALICE EXEMPLO']);
  assert.deepEqual(names('ALICE'), ['ALICE EXEMPLO']);
  assert.deepEqual(names('alice exemplo'), ['ALICE EXEMPLO']);
});
test('T2 accents and apostrophes do not matter (JOSE finds JOSÉ D\'AMOSTRA)', () => {
  for (const q of ['JOSE', 'JOSÉ', 'DAMOSTRA', 'D AMOSTRA', "D'AMOSTRA"]) assert.ok(names(q).includes("JOSÉ D'AMOSTRA"), q);
  assert.deepEqual([...ctx.mkNormTokens("José D'Amostra Jr")], ['JOSE', 'DAMOSTRA']);
  // an older robot reading that lost the letter ("JOS") is still found by JOSE (one letter missing)
  assert.ok(names('JOSE', ctx.mkRowsFrom([{ name: 'JOS DAMOSTRA', flight: '1', d: 0, time: '22:00' }], NOW)).length === 1);
});
test('T3 hyphen, joined surname and any word order', () => {
  for (const q of ['SOUZA', 'FICTICIOSOUZA', 'SOUZA BRUNO', 'FICTICIO']) assert.deepEqual(names(q), ['BRUNO FICTICIO-SOUZA'], q);
});
test('T4 nickname finds the full first name', () => {
  assert.equal(names('BILL TESTWELL')[0], 'WILLIAM TESTWELL');
});
test('T5 one typo is forgiven from 4 letters on, never on 2-3 letters', () => {
  assert.equal(names('TESTWEL')[0], 'WILLIAM TESTWELL');
  assert.equal(names('TSETWELL')[0], 'WILLIAM TESTWELL');
  assert.equal(names('JHON FAKERSON').length, 2);
  assert.deepEqual(names('XQZ'), []);
  assert.equal(ctx.mkTokScore('TSE', ['TESTWELL']), 0);      // 3 letters: no typo rule
  assert.equal(ctx.mkTokScore('TE', ['TESTWELL']), 3);       // a start of a word is not a typo
});
test('T6 same name on two flights: two lines, the exact name first, nothing chosen alone', () => {
  const r = ctx.mkSearch(rows, 'JOHN FAKERSON', NOW);
  assert.deepEqual(Array.from(r, (x) => x.row.name + ' ' + x.row.flight), ['JOHN FAKERSON 702', 'JOHN PAUL FAKERSON 701']);
  const twice = ctx.mkRowsFrom([{ name: 'ALICE EXEMPLO', flight: '701', d: 1, time: '06:45' }, { name: 'ALICE EXEMPLO', flight: '702', d: 1, time: '17:30' }], NOW);
  assert.equal(ctx.mkSearch(twice, 'EXEMPLO', NOW).length, 2);
});
test('gone after take-off: 30 min after departure (D63), or as soon as the server says the plane left', () => {
  assert.deepEqual(names('LEFTEARLY'), []);
  assert.deepEqual(names('AMOSTRAL'), ['PEDRO AMOSTRAL']);
  const v2 = ctx.mkRowsFrom([{ name: 'ALICE EXEMPLO', flight: '701', tail: 'WM', dest: 'MHH', dep_at: new Date(NOW + 2 * H).toISOString(), gone: true }], NOW);
  assert.deepEqual(names('ALICE', v2), []);
});
test('T8 window = now to 36 h: tomorrow 6:45 AM shows at 9 PM, a flight in 2 days does not', () => {
  assert.equal(names('EXEMPLO')[0], 'ALICE EXEMPLO');
  const far = ctx.mkRowsFrom([{ name: 'ALICE EXEMPLO', flight: '1', dep_at: new Date(NOW + 40 * H).toISOString() }], NOW);
  assert.deepEqual(names('ALICE', far), []);
});
test('time unsure (same flight number on two planes) is shown without a time, never guessed', () => {
  const r = ctx.mkRowsFrom([{ name: 'ALICE EXEMPLO', flight: '27', tail: '', dest: 'COX', d: 1, time: '' }], NOW);
  assert.equal(ctx.mkLine(r[0], 'Congo Town'), 'Time unsure · Flight 27 · Congo Town');
});
test('line format "6:45 AM · WM · Marsh Harbour" and the Tomorrow word', () => {
  const a = rows.find((r) => r.name === 'ALICE EXEMPLO');
  assert.equal(ctx.mkLine(a, 'Marsh Harbour'), '6:45 AM · WM · Marsh Harbour');
  assert.equal(ctx.mkDayWord(a, NOW), 'Tomorrow');
});

// Past guests on this device (fictitious). Newest real phone and newest car win (D42).
const real = (v) => String(v || '').replace(/\D/g, '').length === 10 && !/^(\d)\1+$/.test(String(v).replace(/\D/g, ''));
const HIST = [
  { id: 10, name: 'ALICE EXEMPLO', phone: '(305) 555-0142', car: 'BMW X5', color: 'White' },
  { id: 5, name: 'ALICE EXEMPLO', phone: '(305) 555-0100', car: 'AUDI Q7', color: 'Black' },
  { id: 11, name: 'JOHN FAKERSON', phone: '(954) 555-0177', car: 'FORD EXPEDITION', color: 'Black' },
  { id: 12, name: 'WILLIAM TESTWELL', phone: '0000000000', car: '' },
  { id: 3, name: 'WILLIAM TESTWELL', phone: '(561) 555-0190', car: 'RANGE ROVER', color: 'Gray' },
];
const idx = ctx.ciRecurIndex(HIST, real);
test('T7 past guest on a Makers flight = ONE suggestion with phone, car and flight', () => {
  const j = ctx.mkJoin(ctx.mkSearch(rows, 'EXEMPLO', NOW), idx, rows, NOW, '');
  assert.equal(j.items.length, 1);
  assert.equal(j.items[0].rec.phone, '(305) 555-0142');
  assert.equal(j.items[0].rec.car, 'BMW X5');
  assert.equal(j.items[0].mk.tail, 'WM');
  assert.ok(j.used['ALICE EXEMPLO'], 'the past-guest line is not shown twice');
});
test('a fake phone on the newest visit never wins over a real one (D42)', () => {
  assert.equal(idx['WILLIAM TESTWELL'].phone, '(561) 555-0190');
});
test('doubt = never joined: two Makers passengers with that name, or a different phone typed', () => {
  const two = ctx.mkRowsFrom([{ name: 'ALICE EXEMPLO', flight: '701', d: 1, time: '06:45' }, { name: 'ALICE EXEMPLO', flight: '702', d: 1, time: '17:30' }], NOW);
  const j = ctx.mkJoin(ctx.mkSearch(two, 'EXEMPLO', NOW), idx, two, NOW, '');
  assert.ok(j.items.every((x) => !x.rec && x.twin));
  const k = ctx.mkJoin(ctx.mkSearch(rows, 'EXEMPLO', NOW), idx, rows, NOW, '7865550123');
  assert.ok(!k.items[0].rec && k.items[0].pastSameName);
  // middle name differs (JOHN PAUL FAKERSON vs our JOHN FAKERSON): separate lines
  const m = ctx.mkJoin(ctx.mkSearch(rows, 'JOHN FAKERSON', NOW), idx, rows, NOW, '');
  assert.equal(m.items.find((x) => x.mk.name === 'JOHN PAUL FAKERSON').rec, null);
  assert.equal(m.items.find((x) => x.mk.name === 'JOHN FAKERSON').rec.phone, '(954) 555-0177');
});
test('pre-check-in: expected past guests on the next flights, earliest first, gone after take-off', () => {
  const e = ctx.mkExpected(rows, idx, NOW);
  assert.deepEqual(Array.from(e, (x) => x.rec.name), ['ALICE EXEMPLO', 'WILLIAM TESTWELL', 'JOHN FAKERSON']);
  const later = ctx.mkExpected(rows, idx, NOW + 10.5 * H);   // 7:30 AM tomorrow: the 6:45 left
  assert.ok(!later.some((x) => x.rec.name === 'ALICE EXEMPLO'));
});
test('AE04: 01–06 asks AM or PM; PM adds 12 h; other hours pass', () => {
  assert.equal(ctx.depTimeAsk('05:15'), true);
  assert.equal(ctx.depTimeAsk('07:00'), false);
  assert.equal(ctx.depTimeAsk('00:30'), false);
  assert.equal(ctx.depTimePm('05:15'), '17:15');
  assert.equal(ctx.depTime12('17:15'), '5:15 PM');
});

// index.html (no browser): the rules on the real code.
const block = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert.ok(i > 0 && j > i, a); return html.slice(i, j); };
test('return date: suggested, never filled — only the "Yes" button sets it (D45)', () => {
  const f = block('async function ci2MkReturn(', 'function ordinalSuffix(');
  const sets = f.match(/ci2SetRet\(/g) || [];
  assert.equal(sets.length, 1);
  assert.match(f, /ci2El\('ci2MkYes'\)\.onclick = function\(\)\{[^}]*ci2SetRet\(r\.ret\)/);
  assert.match(f, /Return on file: /);
  assert.match(f, /id="ci2MkNo">Other date<\/button>/);
  assert.doesNotMatch(f, /Makers: back|Makers says/);
});
test('draft keeps no consent and is cleared on create, close and sign out', () => {
  const save = block('function ci2DraftSave(', 'function ci2DraftGet(');
  assert.doesNotMatch(save, /consent/);
  assert.match(html, /_ci\.created = true; ci2DraftClear\(\);/);
  assert.match(html, /function closeAll\(\)\{ci2StopCountdown\(\);if\(document\.getElementById\('addOv'\)\.classList\.contains\('on'\)&&typeof ci2DraftClear==='function'\)ci2DraftClear\(\);/);
  assert.match(html, /localStorage\.removeItem\('airvalet_ci_draft'\)/);
});
test('names never go into a text: the check-in suggestion code sends nothing', () => {
  const f = block('// v2-C (Adendo C, owner 12/08)', '// Owner 2026-11-19 (step 7)');
  assert.doesNotMatch(f, /sendServerSms|sendNativeSms|send-sms|templates/);
});
test('guided photos stay OFF by default (owner decision VA01)', () => {
  assert.match(html, /var AV_GUIDED_PHOTOS = false;/);
});
