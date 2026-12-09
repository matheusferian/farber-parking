// node --test tests/reports.test.mjs
// v2-D Reports. Proves, on fictitious closings (stub data, no network):
//  1. a day in Reports (screen + PDF) shows the SAME numbers as that day's Closing photo (crBuildExportMarkup);
//  2. a week / a month is exactly the sum of its closed days; a day with no closing is listed, never a zero;
//  3. no passenger name or phone reaches any Reports page or PDF;
//  4. the old Report prints the same list it previews (the 3 wrong filters: Tomorrow, No Date, Overdue).
// The code under test is read straight from index.html (the CLOSING REPORT and REPORTS v2 blocks), not copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const slice = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i + 1); assert.ok(i > 0 && j > i, 'markers ' + a); return html.slice(i, j); };

function makeCtx(today = '2026-12-09') {
  const el = () => null;
  const ctx = {
    console, Intl, Date, Math, JSON, Number, String, Array, Object, RegExp, Promise, setTimeout,
    document: { querySelector: el, querySelectorAll: () => [], getElementById: el, body: { classList: { contains: () => false } } },
    TAB_VISIBILITY_BY_ROLE: { ADMIN: ['day', 'closingreport', 'report'], IPAD_OPS: ['report'], IPHONE_OPS: ['closingreport'], MANAGER: ['report'], TV_ONLY: [] },
    _currentUserRole: 'ADMIN', SUPABASE_URL: 'https://stub.invalid', DCR_TABLE: 'daily_closing_reports', data: []
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('../utils.js', import.meta.url), 'utf8'), ctx);
  vm.runInContext(slice('// ── CLOSING REPORT ──', '// ══ REPORTS v2 (etapa D) START'), ctx);
  vm.runInContext(slice('// ══ REPORTS v2 (etapa D) START', '// ══ REPORTS v2 (etapa D) END'), ctx);
  vm.runInContext('rpToday = function(){ return ' + JSON.stringify(today) + '; };', ctx);
  return ctx;
}

// ── fictitious closings, Mon Nov 30 – Sun Dec 6 2026 (server trigger math: other = max(B−A,0), total = Stripe + B, diff = B−A) ──
const att = (...v) => v.map(([name, i, o]) => ({ name, time_in: i, time_out: o, active: false }));
function smart(date, ci, de, cu, stripe, counted, tickets, extra = {}) {
  const diff = counted - tickets;
  return Object.assign({ report_date: date, closed_at: date + 'T02:31:00Z', status: 'DRAFT', checked_in_today: ci, delivered_today: de, in_custody_count: cu,
    stripe_tips_cents: stripe, cash_counted_cents: counted, ticket_cash_tips_cents: tickets, other_tips_cents: Math.max(diff, 0), cash_difference_cents: diff,
    total_tips_cents: stripe + counted, cash_reconciliation: diff === 0 ? 'RECONCILED' : diff > 0 ? 'OTHER_TIPS' : 'SHORT', cash_review_ack: diff < 0,
    cash_custodian_name: 'ALEX R', leaving_tomorrow_count: 9, attendants: att(['ALEX R', '06:30', '15:00'], ['JORDAN M', '11:00', '21:30']) }, extra);
}
const ROWS = [
  smart('2026-11-30', 12, 15, 64, 18600, 15200, 15200),
  smart('2026-12-01', 10, 9, 65, 9400, 12000, 10500),                       // other tips $15
  smart('2026-12-02', 13, 11, 67, 18600, 9000, 10200, { attendants: att(['SAM T', '14:00', '21:30']) }),   // short $12, reviewed
  // Thu 12-03: no closing at all
  { report_date: '2026-12-04', closed_at: null, status: 'DRAFT', checked_in_today: 21, delivered_today: 14, in_custody_count: 78, stripe_tips_cents: 1, total_tips_cents: 1, attendants: [] }, // started, never closed
  { report_date: '2026-12-05', closed_at: '2026-12-06T02:10:00Z', checked_in_today: 9, delivered_today: 13, in_custody_count: 74, stripe_tips_cents: 20000, other_tips_cents: 15200,
    total_tips_cents: 35200, cash_counted_cents: null, attendants: att(['DIEGO F', '05:30', '17:30']), cash_custodian_name: '' },               // older closing (Other Tips typed)
  smart('2026-12-06', 11, 24, 61, 50000, 31000, 28000, { leaving_tomorrow_count: 0 }),
  smart('2026-11-23', 8, 7, 60, 10000, 5000, 5000), smart('2026-11-24', 9, 9, 60, 10000, 5000, 5000), smart('2026-11-25', 7, 10, 57, 9000, 4000, 4000)
];
const closed = ROWS.filter(r => r.closed_at && r.report_date >= '2026-11-30');

const tokens = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '|').split('|').map(s => s.replace(/&nbsp;/g, ' ').trim()).filter(Boolean);
const after = (t, label, n = 1) => { let k = -1; for (let c = 0; c < n; c++) k = t.indexOf(label, k + 1); assert.ok(k >= 0, 'label ' + label); return t[k + 1]; };
const before = (t, label) => { const k = t.indexOf(label); assert.ok(k > 0, 'label ' + label); return t[k - 1]; };
const cents = s => { const m = /(−|-)?\$([\d,]+)(?:\.(\d\d))?/.exec(String(s)); assert.ok(m, 'money in ' + s); return (m[1] ? -1 : 1) * (parseInt(m[2].replace(/,/g, ''), 10) * 100 + (m[3] ? +m[3] : 0)); };

// what the Closing photo shows (the WhatsApp JPEG, unchanged code)
function photoNumbers(ctx, row) {
  const t = tokens(ctx.crBuildExportMarkup(row));
  const o = { checkins: +before(t, 'Check-ins'), delivered: +before(t, 'Delivered'), inCustody: +before(t, 'In custody'), total: cents(after(t, 'Total tips')), other: cents(after(t, 'Other tips')) };
  if (row.cash_counted_cents != null) {
    o.cashCounted = cents(after(t, 'Cash counted')); o.ticketCash = cents(after(t, 'Cash tips on tickets')); o.stripe = cents(after(t, 'Stripe (online)'));
    if (t.includes('Cash difference · reviewed')) o.diff = cents(after(t, 'Cash difference · reviewed'));
  } else o.stripe = cents(after(t, 'Stripe tips'));
  return o;
}

test('day: Reports screen and PDF show the same numbers as the Closing photo', () => {
  const ctx = makeCtx();
  for (const row of closed) {
    const p = photoNumbers(ctx, row), f = ctx.rpDayFigures(row);
    const m = ctx.rpBuildModel('day', row.report_date, ROWS, ROWS, '2026-12-09');
    const s = tokens(ctx.rpDayScreen(m)), d = tokens(ctx.rpDocDay(m).blocks.join(''));
    const label = row.report_date;
    for (const k of ['checkins', 'delivered', 'inCustody']) {
      assert.equal(f[k], p[k], label + ' figures ' + k);
      assert.equal(+after(s, { checkins: 'Check-ins', delivered: 'Delivered', inCustody: 'In custody' }[k]), p[k], label + ' screen ' + k);
      assert.equal(+after(d, { checkins: 'Check-ins', delivered: 'Delivered', inCustody: 'In custody' }[k]), p[k], label + ' PDF ' + k);
    }
    assert.equal(f.total, p.total, label + ' total');
    assert.equal(cents(after(s, 'Total tips')), p.total, label + ' screen hero total');
    assert.equal(cents(after(s, 'Total tips', 2)), p.total, label + ' screen total row');
    assert.equal(cents(after(d, 'Total tips')), p.total, label + ' PDF hero total');
    assert.equal(cents(after(d, 'Total tips', 2)), p.total, label + ' PDF total row');
    assert.equal(cents(after(s, 'Stripe (online)')), p.stripe, label + ' screen stripe');
    assert.equal(cents(after(d, 'Stripe (online)')), p.stripe, label + ' PDF stripe');
    if (row.cash_counted_cents != null) {
      assert.equal(cents(after(s, 'Cash counted in the tip box')), p.cashCounted, label + ' screen cash counted');
      assert.equal(cents(after(d, 'Cash counted in the tip box')), p.cashCounted, label + ' PDF cash counted');
      assert.equal(cents(after(s, 'of which on tickets')), p.ticketCash, label + ' screen tickets');
      assert.equal(cents(after(d, 'of which recorded on tickets')), p.ticketCash, label + ' PDF tickets');
      assert.equal(cents(after(s, 'of which other tips')), p.other, label + ' screen other');
      assert.equal(cents(after(d, 'of which other cash tips')), p.other, label + ' PDF other');
      if (p.diff != null) assert.equal(cents(after(d, 'Cash difference')), p.diff, label + ' PDF difference');
    } else {
      assert.equal(cents(after(s, 'Other tips')), p.other, label + ' screen other (older closing)');
      assert.equal(cents(after(d, 'Other tips')), p.other, label + ' PDF other (older closing)');
    }
  }
});

test('week: totals = the sum of the closed days; no closing ≠ zero', () => {
  const ctx = makeCtx();
  const m = ctx.rpBuildModel('week', '2026-12-02', ROWS.filter(r => r.report_date >= '2026-11-30'), ROWS, '2026-12-09');
  const p = m.p, photos = closed.map(r => photoNumbers(ctx, r));
  const sum = k => photos.reduce((s, x) => s + x[k], 0);
  assert.equal(p.closedDays, 5);
  assert.equal(p.openDays, 2, 'Thu (none) + Fri (started, never closed)');
  assert.equal(p.checkins, sum('checkins'));
  assert.equal(p.delivered, sum('delivered'));
  assert.equal(p.total, sum('total'));
  assert.equal(p.stripe, sum('stripe'));
  assert.equal(p.inCustody, photos[photos.length - 1].inCustody, 'in custody = at the last closing');
  assert.equal(p.shortDays, 1); assert.equal(p.shortCents, 1200);
  // the draft of Fri (21 check-ins, 1 cent) never enters the sums
  assert.ok(!p.list.find(x => x.date === '2026-12-04').f);
  const d = tokens(ctx.rpDocPeriod(m).blocks.join(''));
  const w = d.indexOf('Week');
  assert.deepEqual(d.slice(w + 1, w + 4).map(Number), [p.checkins, p.delivered, p.inCustody]);
  assert.equal(cents(d[w + 6]), p.total, 'PDF week total row');
  assert.equal(d.filter(x => x === 'Not closed').length, 2, 'two days shown as Not closed');
  // Thu and Fri appear as no closing, not as a 0 row
  const thu = d.indexOf('Thu, Dec 3'); assert.equal(d[thu + 1], 'No closing');
  const fri = d.indexOf('Fri, Dec 4'); assert.equal(d[fri + 1], 'Closing started, not finished');
  // previous week Nov 23–29 had only 3 closings: not compared (see the Δ test)
  assert.equal(m.prev, null);
});

test('running week compares with the same days of last week', () => {
  const ctx = makeCtx('2026-12-02');
  const m = ctx.rpBuildModel('week', '2026-12-02', ROWS.filter(r => r.report_date >= '2026-11-30' && r.report_date <= '2026-12-02'), ROWS, '2026-12-02');
  assert.equal(m.partial, true);
  assert.equal(m.p.futureDays, 4);
  assert.equal(m.prev.nDays, 7); assert.equal(m.prev.list.length, 3, 'Mon–Wed of last week only');
  assert.equal(m.prev.checkins, 8 + 9 + 7);
  assert.match(ctx.rpDelta(m.p.checkins, m.prev.checkins).txt, /^\+46% vs 24$/);
});

test('month: weeks inside the month add up to the month', () => {
  const ctx = makeCtx();
  const cur = ROWS.filter(r => r.report_date >= '2026-12-01');
  const m = ctx.rpBuildModel('month', '2026-12-09', cur, ROWS, '2026-12-09');
  const doc = ctx.rpDocPeriod(m), d = tokens(doc.blocks.join(''));
  assert.equal(m.p.closedDays, 4);
  assert.equal(m.p.checkins, 10 + 13 + 9 + 11);
  assert.equal(m.p.futureDays, 31 - 9);
  // Week by week table: Dec 1 – Dec 6 (Tue–Sun) + Dec 7 – Dec 13 … ; sum of the weeks = month
  const wk = d.indexOf('Week by week'); assert.ok(wk > 0);
  assert.equal(after(d, 'Dec 1 – Dec 6'), String(m.p.checkins));
  assert.equal(m.prev, null, 'running month: compared only with Nov 1–9, which had no closings (nothing invented)');
  const nov = ctx.rpBuildModel('month', '2026-11-15', ROWS.filter(r => r.report_date < '2026-12-01'), ROWS, '2026-12-09');
  assert.equal(nov.partial, false); assert.equal(nov.p.closedDays, 4, 'November: 23, 24, 25, 30 closed');
  assert.equal(nov.p.checkins, 8 + 9 + 7 + 12);
});

test('privacy: no passenger name or phone in any Reports page or PDF', () => {
  const ctx = makeCtx();
  ctx.data = [{ name: 'DANIEL REYES', phone: '3055550101', ticket: '1208-1', status: 'PENDING', ret: '12/10/2026' }, { name: 'LAURA BENNETT', phone: '3055550102', ticket: 'A-1208-2', status: 'NO DATE', ret: '' }];
  const out = [
    ctx.rpDayScreen(ctx.rpBuildModel('day', '2026-12-02', ROWS, ROWS, '2026-12-09')),
    ctx.rpDocDay(ctx.rpBuildModel('day', '2026-12-02', ROWS, ROWS, '2026-12-09')).blocks.join(''),
    ctx.rpPeriodScreen(ctx.rpBuildModel('week', '2026-12-02', ROWS, ROWS, '2026-12-09')),
    ctx.rpDocPeriod(ctx.rpBuildModel('week', '2026-12-02', ROWS, ROWS, '2026-12-09')).blocks.join(''),
    ctx.rpDocPeriod(ctx.rpBuildModel('month', '2026-12-02', ROWS, ROWS, '2026-12-09')).blocks.join('')
  ].join('\n');
  for (const s of ['DANIEL', 'Reyes', 'LAURA', 'Bennett', '555', '1208-1', 'A-1208-2']) assert.ok(!out.toUpperCase().includes(s.toUpperCase()), 'leaked ' + s);
  // and the Reports code never reads the passenger list or the passengers table
  const blk = slice('// ══ REPORTS v2 (etapa D) START', '// ══ REPORTS v2 (etapa D) END');
  assert.ok(!/sbGet\(|rest\/v1\/passengers|[^\w.'"-]data\s*[.[]|\bdata\.filter|\.phone\b/.test(blk), 'Reports block must not read passenger data');
});

test('old Report: the PDF prints exactly the list the preview shows (Tomorrow, No Date, Overdue fixed)', () => {
  const ctx = makeCtx();
  vm.runInContext(slice('// ── REPORT ─────', '// ── SUPABASE AUTH'), ctx);
  vm.runInContext(slice('var _rType = ', '// ── LEAVING TOMORROW WHATSAPP EXPORT'), ctx);
  const day = n => { const t = new Date(); t.setDate(t.getDate() + n); return (t.getMonth() + 1) + '/' + t.getDate() + '/' + t.getFullYear(); };
  ctx.data = [
    { name: 'T TODAY', ticket: '1', status: 'PENDING', ret: day(0) }, { name: 'T TOMORROW', ticket: '2', status: 'PENDING', ret: day(1) },
    { name: 'T LATE', ticket: '3', status: 'PENDING', ret: day(-2) }, { name: 'T NODATE', ticket: '4', status: 'NO DATE', ret: '' },
    { name: 'T GONE', ticket: '5', status: 'DELIVERED', ret: day(-1) }, { name: 'T LATER', ticket: '6', status: 'PENDING', ret: day(5) }
  ];
  let doc = '';
  ctx.window = { open: () => ({ document: { write: h => { doc = h; }, close() {} }, print() {} }) };
  const printed = () => (doc.split('<tbody>')[1] || '').split('</tbody>')[0].match(/<tr>/g)?.length || 0;
  const names = () => ['T TODAY', 'T TOMORROW', 'T LATE', 'T NODATE', 'T GONE', 'T LATER'].filter(n => doc.includes('<td>' + n + '</td>'));
  const expect = { all_pending: ['T TODAY', 'T TOMORROW', 'T LATE', 'T NODATE', 'T LATER'], arriving_tomorrow: ['T TOMORROW'], no_date: ['T NODATE'], today: ['T TODAY'], overdue: ['T LATE'] };
  for (const type of Object.keys(expect)) {
    ctx._rType = type;
    ctx.generatePDF('share');
    assert.deepEqual(names(), expect[type], type + ' printed list');
    assert.equal(printed(), ctx.reportRowsFor(type).length, type + ' PDF rows = preview rows');
    assert.ok(doc.includes(ctx.REPORT_TYPE_LABELS[type]), type + ' label');
  }
});

test('no misleading Δ: a previous period with clearly fewer closings is not compared', () => {
  const ctx = makeCtx();
  // November: 4 closed days; October: none → no Δ, no note
  const nov = ctx.rpBuildModel('month', '2026-11-15', ROWS, ROWS, '2026-12-09');
  assert.equal(nov.prev, null); assert.equal(nov.prevNote, '');
  // week Nov 30–Dec 6 (5 closed) vs Nov 23–29 (3 closed): 3 < ceil(5*0.8)=4 → not compared, says why
  const wk = ctx.rpBuildModel('week', '2026-12-02', ROWS, ROWS, '2026-12-09');
  assert.equal(wk.prev, null);
  assert.match(wk.prevNote, /only 3 closed days against 5/);
  assert.ok(!/ vs /.test(tokens(ctx.rpPeriodScreen(wk)).join(' ').replace('Compared', '')), 'no "vs" figures');
});
