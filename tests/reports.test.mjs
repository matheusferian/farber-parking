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
    if (row.cash_reconciliation === 'SHORT') {
      // critique D3: as on the Closing photo — tickets, counted, short; never an "of which" bigger than the whole
      for (const [t, w] of [[s, 'screen'], [d, 'PDF']]) {
        assert.equal(cents(after(t, 'Cash tips on tickets')), p.ticketCash, label + ' ' + w + ' tickets (short day)');
        assert.equal(cents(after(t, 'Cash counted')), p.cashCounted, label + ' ' + w + ' counted (short day)');
        assert.equal(cents(after(t, 'Short')), p.diff, label + ' ' + w + ' short');
        assert.ok(!t.some(x => /^of which/.test(x)), label + ' ' + w + ': no "of which" on a short day');
      }
    } else if (row.cash_counted_cents != null) {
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
  const fri = d.indexOf('Fri, Dec 4'); assert.equal(d[fri + 1], 'Started, never finished');
  // critique D5: "Cash is with" is a column of the day table; no separate Cash custody block
  assert.ok(d.includes('Cash is with') && !d.includes('Cash custody'));
  assert.equal(d[d.indexOf('Mon, Nov 30') + 7], 'Alex R', 'cash is with, in the day row');
  // critique D3: on the screen too the cash lines add up — on tickets + other cash tips − short = cash at closing
  const sc = tokens(ctx.rpPeriodScreen(m));
  const cash = cents(after(sc, 'Cash at closing')), tk = cents(after(sc, 'on tickets')), ot = cents(after(sc, 'other cash tips')), sh = cents(after(sc, 'Cash short (reviewed)'));
  assert.equal(sh, -1200);
  assert.equal(tk + ot + sh, cash, 'screen: tickets + other − short = cash');
  assert.equal(cents(after(sc, 'Stripe (online)')) + cash, p.total, 'screen: Stripe + cash = total');
  const pc = cents(after(d, 'Cash at closing', 2)), ptk = cents(after(d, 'on tickets')), pot = cents(after(d, 'other cash tips')), psh = cents(after(d, 'Cash short (reviewed)'));
  assert.equal(ptk + pot + psh, pc, 'PDF: tickets + other − short = cash');
  // previous week Nov 23–29 had only 3 closings: not compared (see the Δ test)
  assert.equal(m.prev, null);
});

test('running week compares with the same days of last week (once 5 days are closed)', () => {
  // Mon–Wed only: 3 closed days each → too few to compare (R2 N3), and it says why
  const ctx = makeCtx('2026-12-02');
  const m = ctx.rpBuildModel('week', '2026-12-02', ROWS.filter(r => r.report_date >= '2026-11-30' && r.report_date <= '2026-12-02'), ROWS, '2026-12-02');
  assert.equal(m.partial, true);
  assert.equal(m.p.futureDays, 4);
  assert.equal(m.prev, null);
  assert.equal(m.prevNote, 'Not compared: this week has 3 closed days, the same days last week 3 (at least 5 each are needed).');
  // Mon–Fri closed this week and last week: compared with the same 5 days only (not the whole of last week)
  const day = (d, ci) => smart(d, ci, 10, 60, 10000, 5000, 5000);
  const last = [16, 17, 18, 19, 20, 21, 22].map((n, i) => day('2026-11-' + n, 10));            // Mon–Sun, 10 check-ins each
  const cur = [23, 24, 25, 26, 27].map(n => day('2026-11-' + n, 12));                          // Mon–Fri, 12 each
  const ctx2 = makeCtx('2026-11-27');
  const r = ctx2.rpBuildModel('week', '2026-11-27', cur, last.concat(cur), '2026-11-27');
  assert.equal(r.prev.list.length, 5, 'Mon–Fri of last week only');
  assert.equal(r.prev.checkins, 50);
  assert.equal(r.prevLabel, 'same days last week');
  assert.match(ctx2.rpDelta(r.p.checkins, r.prev.checkins).txt, /^\+20% vs 50$/);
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

test('no misleading Δ: compared only when both periods have the same closed days (±1) — screen and PDF say why', () => {
  const ctx = makeCtx();
  // November: 4 closed days; October: none
  const nov = ctx.rpBuildModel('month', '2026-11-15', ROWS, ROWS, '2026-12-09');
  assert.equal(nov.prev, null); assert.equal(nov.prevNote, 'Not compared: last month has no closings.');
  // week Nov 30–Dec 6 (5 closed) vs Nov 23–29 (3 closed): differ by 2 → not compared
  const wk = ctx.rpBuildModel('week', '2026-12-02', ROWS, ROWS, '2026-12-09');
  assert.equal(wk.prev, null);
  assert.equal(wk.prevNote, 'Not compared: this week has 5 closed days, last week 3.');
  for (const t of [tokens(ctx.rpPeriodScreen(wk)), tokens(ctx.rpDocPeriod(wk).blocks.join(''))]) {
    assert.ok(t.includes(wk.prevNote), 'the reason is printed');
    assert.ok(!t.some(x => / vs /.test(x)), 'no Δ figures');
  }
  // critique D1 case: the CURRENT week has fewer closings (3 of 7) than last week (6 of 7) → no "−50%"
  const full = d => smart(d, 10, 10, 60, 10000, 5000, 5000);
  const prev6 = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'].map(full);
  const cur3 = ['2026-11-23', '2026-11-24', '2026-11-25'].map(full);
  const w3 = ctx.rpBuildModel('week', '2026-11-25', cur3, prev6.concat(cur3), '2026-12-09');
  assert.equal(w3.prev, null);
  assert.equal(w3.prevNote, 'Not compared: this week has 3 closed days, last week 6.');
  assert.ok(!ctx.rpDocPeriod(w3).blocks.join('').includes('−50%'));
  // ±1 and at least 5 each → compared
  const cur5 = cur3.concat(['2026-11-26', '2026-11-27'].map(full));
  const w5 = ctx.rpBuildModel('week', '2026-11-25', cur5, prev6.concat(cur5), '2026-12-09');
  assert.ok(w5.prev && w5.prev.closedDays === 6, '5 vs 6 closed days: compared');
  assert.equal(w5.prevNote, '');
  // ±1 but small (4 vs 4) → not compared (R2 N3)
  const cur4 = cur3.concat([full('2026-11-26')]), prev4 = prev6.slice(0, 4);
  const w4 = ctx.rpBuildModel('week', '2026-11-25', cur4, prev4.concat(cur4), '2026-12-09');
  assert.equal(w4.prev, null);
  assert.equal(w4.prevNote, 'Not compared: this week has 4 closed days, last week 4 (at least 5 each are needed).');
  // an old-form (v1) day in the previous period → not compared: v1 saved other totals (R2 N3)
  const v1row = { report_date: '2026-11-22', status: 'FINALIZED', closed_at: null, finalized_at: '2026-11-23T01:00:00Z', checked_in_today: 9, delivered_today: 9, cash: 50 };
  const wv = ctx.rpBuildModel('week', '2026-11-25', cur5, prev6.concat([v1row], cur5), '2026-12-09');
  assert.equal(wv.prev, null);
  assert.equal(wv.prevNote, 'Not compared: last week has days closed in the old form (other totals).');
});

test('old-form closings (Daily Closing v1, Jul 12 – Sep 30: FINALIZED, no closed_at) count as closed with their own numbers', () => {
  const ctx = makeCtx();
  const v1 = (date, extra = {}) => Object.assign({ report_date: date, status: 'FINALIZED', closed_at: null, finalized_at: date + 'T01:40:00Z', total_cars: 48, checked_in_today: 14, delivered_today: 11,
    cash: 120.5, card: 60, venmo: 25, cash_app: 0, zelle: 10, money_left: 20, attendants: att(['ALEX R', '06:00', '18:00']) }, extra);
  const rows = [v1('2026-09-14'), v1('2026-09-15', { cash: '80', card: '0', venmo: null, zelle: '' }), { report_date: '2026-09-16', status: 'DRAFT', closed_at: null, checked_in_today: 5 }];
  const day = ctx.rpBuildModel('day', '2026-09-14', rows, rows, '2026-12-09');
  assert.ok(day.f && day.f.v1, 'closed, old form');
  assert.equal(day.f.total, 12050 + 6000 + 2500 + 1000);
  const s = tokens(ctx.rpDayScreen(day)), d = tokens(ctx.rpDocDay(day).blocks.join(''));
  for (const t of [s, d]) {
    assert.equal(cents(after(t, 'Cash')), 12050); assert.equal(cents(after(t, 'Card')), 6000); assert.equal(cents(after(t, 'Venmo')), 2500); assert.equal(cents(after(t, 'Zelle')), 1000);
    assert.equal(+after(t, 'Total cars'), 48); assert.equal(+after(t, 'Check-ins'), 14);
    assert.equal(cents(after(t, 'Total tips', 2)), 21550);
  }
  assert.ok(ctx.rpDocDay(day).meta.includes('Closed (old form)'));
  const wk = ctx.rpBuildModel('week', '2026-09-15', rows, rows, '2026-12-09');
  assert.equal(wk.p.closedDays, 2); assert.equal(wk.p.v1Days, 2);
  assert.equal(wk.p.total, 21550 + 8000);
  assert.equal(wk.p.cash, 12050 + 8000, 'cash in hand of the old form');
  const sc = tokens(ctx.rpPeriodScreen(wk));
  assert.equal(sc.filter(x => x === 'Closed (old form)').length, 2, 'both old-form days say so');
  assert.ok(sc.includes('Started, never finished'), 'the v1 draft');
  const pd = tokens(ctx.rpDocPeriod(wk).blocks.join(''));
  assert.equal(pd[pd.indexOf('Mon, Sep 14') + 3], '—', 'no custody count in the old form');
  // R2 N2: with an old-form day the money column is "Card", not "Stripe"
  assert.ok(pd.includes('Card') && !pd.includes('Stripe'), 'column header Card');
  const nv = tokens(ctx.rpDocPeriod(ctx.rpBuildModel('week', '2026-12-02', ROWS, ROWS, '2026-12-09')).blocks.join(''));
  assert.ok(nv.includes('Stripe') && !nv.includes('Card'), 'no old-form day: Stripe');
});
