// node --test tests/messages-v2.test.mjs
// v2-B Messages: the rules the owner set for texts (BRIEF rules 4, 5, 10; HISTORICO D97-D99, D105),
// checked on the real code blocks of index.html (no browser) and on the templates migration (not applied).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sql = readFileSync(new URL('../migrations/20261170_airvalet_sms_templates.sql', import.meta.url), 'utf8');
const between = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i); assert.ok(i > 0 && j > i, `block ${a}`); return html.slice(i, j); };

const store = {};
const ctx = {
  localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
  _currentUserRole: 'ADMIN', isTvMode: () => false,
  vpTime: t => t, paxById: () => null, console,
};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../utils.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(between('// PROPOSAL (juridico, D98)', 'function onInboxDraft('), ctx);
vm.runInContext(between('// ── v2-B QUICK REPLIES', '// ── v2-B TEMPLATES'), ctx);
vm.runInContext(between('// ── v2-B TEMPLATES', 'function tplOpen('), ctx);
vm.runInContext(between('function tplField(', 'function tplRefresh('), ctx);
vm.runInContext('var _tpl_ = _tpl; var QR = QR_BUILTIN; var SUG = TPL_SUGGESTED; var VARS = TPL_VARS;', ctx);

const NAME_VAR = /\{(first_?name|last_?name|name|guest|passenger)\}/i;

test('prefix "Makers Air Valet:" on replies is ON (owner 2026-12-09, RESUMO_TDAH #2); chat never gets it', () => {
  assert.equal(ctx.SMS_PREFIX_ON, true);
  assert.equal(ctx.smsFinalBody('Noted, thank you!', true), 'Makers Air Valet: Noted, thank you!');
  assert.equal(ctx.smsFinalBody('Noted, thank you!', false), 'Noted, thank you!');
  assert.equal(ctx.smsFinalBody('Farber Parking: Noted', true), 'Farber Parking: Noted'); // old prefix never doubled
  assert.equal(ctx.smsFinalBody('Makers Air Valet: Noted', true), 'Makers Air Valet: Noted');
  assert.equal(ctx.smsStripPrefix('Farber Parking: Noted, thank you!'), 'Noted, thank you!');
});

test("today's 4 quick replies are kept word for word (no function lost)", () => {
  assert.deepEqual(Array.from(ctx.QR, q => q.text), [
    'No problem, see you then!',
    'Noted, thank you!',
    "Welcome back! Your key is on the driver's side tire. Have a safe drive!",
    'Welcome back! Your car is waiting for you at U.S. Customs. You already have your key. Safe travels!',
  ]);
  // Key on tire never for an Ascend return; At Customs only with the key with the passenger (D105, 11/06)
  const labels = p => Array.from(ctx.qrList(p), q => q.label);
  assert.ok(!labels({ return_operator: 'ASCEND', ticket: 'A-1201-1' }).includes('Key on tire'));
  assert.ok(labels({ return_operator: 'MAKERS', ticket: '1201-1' }).includes('Key on tire'));
  assert.ok(!labels({ return_operator: 'MAKERS' }).includes('At Customs, key with you'));
  assert.ok(labels({ return_operator: 'MAKERS', key_with_guest: true }).includes('At Customs, key with you'));
});

test('no passenger name variable exists anywhere (rule 10 / D97)', () => {
  for (const k of Object.keys(ctx.VARS)) assert.ok(!/name/i.test(k), k);
  for (const s of ctx.SUG) assert.ok(!NAME_VAR.test(s[3]), s[0]);
  const ck = ctx.tplChecks({ body: 'Makers Air Valet: Hi {first_name}, your car is ready.', applies_to: ['MAKERS'] });
  assert.equal(ck.every(c => c.ok), false);
  assert.ok(!/first_name|last_name/.test(sql), 'migration has no name variable');
});

test('every suggested template passes the editor checks, is 1 text with the longest values, and is OFF', () => {
  for (const s of ctx.SUG) {
    const t = { body: s[3], applies_to: s[4], context_rule: s[5] };
    const bad = ctx.tplChecks(t).filter(c => !c.ok).map(c => c.t);
    assert.equal(bad.join(' | '), '', s[0]);
    assert.ok(ctx.tplWorst(s[3]).length <= 160, s[0]);
  }
  const rows = ctx.tplBuiltinRows();
  assert.ok(rows.filter(r => !r.is_system).every(r => r.status === 'DRAFT'));
  // migration: the same 10 suggestions, all DRAFT; only the 4 system replies are ACTIVE
  for (const s of ctx.SUG) assert.ok(sql.includes(`('${s[0]}',`), s[0]);
  assert.equal((sql.match(/'ACTIVE', true,/g) || []).length, 4);
  assert.equal((sql.match(/'DRAFT', \d+\)/g) || []).length, 10);
});

test('editor checks block marketing, tips, key location, airline promises and the Makers phone outside Makers', () => {
  const bad = (body, ap = ['MAKERS', 'ASCEND', 'OTHER']) => ctx.tplChecks({ body, applies_to: ap }).some(c => !c.ok);
  assert.ok(bad('Makers Air Valet: 20% off car wash today!'));
  assert.ok(bad('Makers Air Valet: Thanks! Tip link: farberparking.com/tip'));
  assert.ok(bad('Makers Air Valet: Your key is on the front tire.'));
  assert.ok(bad('Makers Air Valet: We booked your seat.'));
  assert.ok(bad('Makers Air Valet: Call Makers at (954) 771-0330.', ['ASCEND']));
  assert.ok(!bad('Makers Air Valet: Call Makers at (954) 771-0330.', ['MAKERS']));
  assert.ok(bad('Makers Air Valet: see https://bit.ly/x'));
  assert.ok(bad('No problem, see you then!'));                 // no brand
  assert.ok(bad('Makers Air Valet: It’s ready'));                // curly quote → not GSM-7
});

test('STOP / "No texts" / "asked to stop" block texting, with the reason', () => {
  ctx._smsBlocks.phones['+13055550100'] = 1;
  ctx._smsBlocks.pids[7] = 1; ctx._smsBlocks.pids[8] = 2;
  assert.equal(ctx.smsTextBlock({ id: 1, phone: '305-555-0100' }).code, 'STOP');
  assert.equal(ctx.smsTextBlock({ id: 7, phone: '305-555-0199' }).code, 'NO_TEXTS');
  assert.equal(ctx.smsTextBlock({ id: 8, phone: '305-555-0198' }).code, 'ASKED_STOP');
  assert.equal(ctx.smsTextBlock({ id: 9, phone: '305-555-0197' }), null);
  assert.equal(ctx.smsTextBlock({ id: 9 }, { opted_out: true }).code, 'STOP');
});

test('opt-out in plain words is noticed; keywords and normal replies are not', () => {
  for (const t of ['Please stop texting me', 'remove me from this list', "don't text me again", 'unsubscribe']) assert.ok(ctx.smsLooksOptOut(t), t);
  for (const t of ['STOP', 'PASS', 'Landing at 4:30', 'Is the car at Hangar 19?', 'thanks!']) assert.ok(!ctx.smsLooksOptOut(t), t);
});

test('car names in texts keep makes and models readable (BMW X5, never "Bmw X5")', () => {
  assert.equal(ctx.smsCarName('BMW X5'), 'BMW X5');
  assert.equal(ctx.smsCarName('RANGE ROVER'), 'Range Rover');
  assert.equal(ctx.smsCarName('MERCEDES-BENZ GLE COUPE'), 'Mercedes-Benz GLE Coupe');
  assert.equal(ctx.smsCarName('TESLA MODEL Y'), 'Tesla Model Y');
});

// ── post-critique B ──
test('"No texts" and "asked to stop" also hold for the phone number (other tickets, same phone)', () => {
  ctx.data = [{ id: 20, phone: '305-555-0300' }, { id: 21, phone: '(305) 555-0300' }, { id: 22, phone: '305-555-0301' }];
  ctx._smsBlocks.pids[20] = 1;
  const b = ctx.smsTextBlock({ id: 21, phone: '305 555 0300' });
  assert.equal(b && b.code, 'NO_TEXTS'); assert.equal(b.phone, true);
  assert.equal(ctx.smsTextBlock({ id: 22, phone: '305-555-0301' }), null);
  ctx._smsBlocks.pids[22] = 2;
  assert.equal(ctx.smsTextBlock({ id: 23, phone: '+1 305 555 0301' }).code, 'ASKED_STOP');
  // a choice saved on this device for a ticket not in the list yet (offline check-in just uploaded)
  ctx._smsBlocks.tel['+13055550302'] = { v: 1, pid: 99 };
  assert.equal(ctx.smsTextBlock({ id: 24, phone: '305-555-0302' }).code, 'NO_TEXTS');
  // offline "No texts" is carried to the upload
  assert.ok(html.includes('declined: !withText'));
  assert.ok(readFileSync(new URL('../offline-db.js', import.meta.url), 'utf8').includes('declined: !!sms.declined'));
  assert.ok(/rec\.sms\.declined && id && typeof smsRecordDecline/.test(html));
});

test('links: same rule as the server (bit.ly and look-alike domains refused)', () => {
  for (const t of ['Makers Air Valet: bit.ly/x', 'Makers Air Valet: farberos.com.evil.io/a', 'Makers Air Valet: evil.com', 'Makers Air Valet: www.google.com'])
    assert.equal(ctx.smsLinksOk(t), false, t);
  for (const t of ['Makers Air Valet: https://go.farberparking.com/p/x1', 'Makers Air Valet: www.farberos.com/t', 'Makers Air Valet: at U.S. Customs at 4:30.'])
    assert.equal(ctx.smsLinksOk(t), true, t);
  const srv = readFileSync(new URL('../supabase/functions/_shared/sms/templates.ts', import.meta.url), 'utf8');
  assert.ok(srv.includes(ctx.SMS_LINK_RE.source), 'LINK_RE is the server one');
  assert.ok(srv.includes(ctx.SMS_OWN_DOMAIN_RE.source), 'OWN_DOMAIN_RE is the server one');
  assert.ok(sql.includes('airvalet_sms_links_ok(body)'));
});

test('D105: a reply that says where the key is never goes to Ascend; built-in rules are locked', () => {
  const ok = (ap, rule) => ctx.tplChecks({ body: "Makers Air Valet: Welcome back! Your key is on the driver's side tire.", applies_to: ap, context_rule: rule, is_system: true }).every(c => c.ok);
  assert.equal(ok(['MAKERS', 'OTHER'], 'NOT_ASCEND_RETURN'), true);
  assert.equal(ok(['MAKERS', 'ASCEND', 'OTHER'], 'ANY'), false);
  ctx._tpl.ed = { is_system: true, applies_to: ['MAKERS', 'OTHER'], context_rule: 'NOT_ASCEND_RETURN' };
  ctx.tplApplies('ASCEND'); ctx.tplField('context_rule', 'ANY');
  assert.deepEqual(Array.from(ctx._tpl.ed.applies_to), ['MAKERS', 'OTHER']);
  assert.equal(ctx._tpl.ed.context_rule, 'NOT_ASCEND_RETURN');
  ctx._tpl.ed = null;
  assert.ok(sql.includes('SYSTEM_TEMPLATE_RULE_LOCKED') && sql.includes('airvalet_sms_templates_key_not_ascend'));
});
