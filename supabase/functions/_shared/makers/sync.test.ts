// deno test supabase/functions/_shared/makers/  — synthetic names only.
import { assertEquals } from 'jsr:@std/assert@1';
import { HeldCar, isAscendFlight, lookupNextLanding, lookupReturn, namesOf, paxName, pickTrip, runLive, runSync, SuiteLike, tripFromFlights } from './sync.ts';
import type { Leg, PaxRow, Trip } from './suite.ts';

const LEGS: Leg[] = [
  { date: '11/07/2026', dep: '06:45', arr: '07:40', flight: '123', from: 'FXE', to: 'RSD', tail: 'N146WM' },
  { date: '11/07/2026', dep: '07:55', arr: '08:30', flight: '123', from: 'RSD', to: 'TYM', tail: 'N146WM' },
  { date: '11/07/2026', dep: '09:30', arr: '11:21', flight: '2407', from: 'COX', to: 'FXE', tail: 'N208JH' },
  { date: '11/07/2026', dep: '16:15', arr: '17:41', flight: '954', from: 'ELH', to: 'FXE', tail: 'N740RV' },
  { date: '11/07/2026', dep: '08:00', arr: '09:00', flight: '2404', from: 'FXE', to: 'COX', tail: 'N208JH' },
  { date: '11/07/2026', dep: '12:45', arr: '13:30', flight: '516', from: 'FXE', to: 'COX', tail: 'N146WM' },
];
const IN: PaxRow[] = [
  { date: '11/7/2026', flight: '2407', from: 'COX', to: 'FXE', last: 'SAMPLETT', first: 'DAVID', retDate: '' },
  { date: '11/7/2026', flight: '2407', from: 'COX', to: 'FXE', last: 'STRANGER', first: 'ANN', retDate: '' },
  { date: '11/7/2026', flight: '954', from: 'ELH', to: 'FXE', last: 'DEETEST', first: 'DOUG', retDate: '' },
];
const OUT: PaxRow[] = [
  { date: '11/7/2026', flight: '123', from: 'FXE', to: 'RSD', last: 'R1', first: 'A', retDate: '11/7/2026' },
  { date: '11/7/2026', flight: '123', from: 'FXE', to: 'TYM', last: 'T1', first: 'A', retDate: '11/9/2026' },
  { date: '11/7/2026', flight: '123', from: 'FXE', to: 'TYM', last: 'T2', first: 'B', retDate: '' },
  { date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: 'A', first: 'B', retDate: '' },
  { date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: 'A', first: 'B', retDate: '' },   // same person twice (round trip)
  { date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: 'C', first: 'D', retDate: '' },
];
const TRIPS: Record<string, Trip[]> = {
  DOCTEST: [{ last: 'DOCTEST', first: 'RANDALL', dep: '2026-11-01', depTime: '12:45', ret: '2026-11-13', retTime: '16:15' }],
  GILLTEST: [{ last: 'GILLTEST', first: 'RICHARD', dep: '2026-11-01', depTime: '12:45', ret: '2026-11-09', retTime: '08:15' }],
  OPEN: [{ last: 'OPEN', first: 'PAT', dep: '2026-11-02', depTime: '12:45', ret: '', retTime: '' }],
  OLD: [{ last: 'OLD', first: 'SAM', dep: '2025-11-02', depTime: '12:45', ret: '2025-11-09', retTime: '10:00' }],
};
function fake(calls: string[]): SuiteLike {
  return {
    schedule: async (mdy) => { calls.push('schedule ' + mdy); return mdy === '11/7/2026' ? LEGS : []; },
    passengers: async (mdy, d) => { calls.push(`pax ${mdy} ${d.to ? 'to' : 'from'}`); return mdy !== '11/7/2026' ? [] : d.to ? IN : OUT; },
    trips: async (last) => { calls.push('trips ' + last); return TRIPS[last] || []; },
  };
}
const car = (id: number, name: string, ret: string | null, extra: Partial<HeldCar> = {}): HeldCar =>
  ({ id, ticket: 'T' + id, name, ret, status: 'PENDING', return_flight: null, departure_time: null, return_operator: 'MAKERS', checkin: '2026-11-01', ...extra });

Deno.test('evening run: tomorrow match + Makers return dates + departures', async () => {
  const calls: string[] = [];
  const r = await runSync(fake(calls), {
    date: '2026-11-07', today: '2026-11-06', feedback: [],
    pool: [
      car(1, 'DAVID SAMPLET', '11/7/2026', { checkin: '2026-10-31' }),   // on tomorrow's flight (typo)
      car(2, 'RANDALL DOCTEST', '11/7/2026'),                              // Makers says 11/13
      car(3, 'RICHARD GILLTEST', '11/9/2026'),                                // same date: nothing
      car(4, 'PAT OPEN', '11/20/2026', { checkin: '2026-11-02' }),        // no return booked in Makers
      car(5, 'SAM OLD', '11/9/2026', { checkin: '2026-11-02' }),          // only an old trip: not found
      car(6, 'ASC GUEST', '11/7/2026', { return_operator: 'ASCEND' }),   // Ascend: never looked up
    ],
  });
  assertEquals(r.inbound.map((f) => `${f.flight} ${f.route} ${f.time} ${f.pax}`), ['2407 COX-FXE 11:21 2', '954 ELH-FXE 17:41 1']);
  assertEquals(r.inbound.map((f) => f.dep), ['09:30', '16:15']); // island departure, for ON THE WAY on the TV
  assertEquals(r.outbound.map((f) => `${f.flight} ${f.time} ${f.pax}`), ['123 06:45 3', '2404 08:00 2']);
  // route = first stop only; dests = where the people on board go (owner 2026-11-12: FXE-SAQ then Staniel / Great Harbour)
  assertEquals(r.outbound[0].route, 'FXE-RSD');
  assertEquals(r.outbound[0].dests, [{ to: 'TYM', pax: 2 }, { to: 'RSD', pax: 1 }]);
  assertEquals(r.outbound[1].dests, [{ to: 'COX', pax: 2 }]);
  assertEquals(r.outbound[0].day_trips, 0);   // R1: return date the same day but on no flight back to FXE → not a day trip (owner 11/07)
  const g = r.match.matches.find((m) => m.passenger_id === 1)!;
  assertEquals([g.state, g.suggest_flight, g.suggest_time, g.suggest_name], ['ok', 'JH', '11:21', 'DAVID SAMPLETT']);
  assertEquals(r.match.missing.map((m) => m.passenger_id).sort(), [2, 6]);
  assertEquals(r.date_diffs, [{ passenger_id: 2, ticket: 'T2', system_name: 'RANDALL DOCTEST', ours: '11/7/2026', makers: '2026-11-13' }]);
  assertEquals(r.no_return.map((x) => x.passenger_id), [4]);
  assertEquals(r.not_found, 1);
  assertEquals(r.not_found_list.map((x) => x.passenger_id), [5]);
  assertEquals(calls.includes('trips SAMPLET'), false);   // already settled by tomorrow's flight
  assertEquals(calls.includes('trips GUEST'), false);     // Ascend
  assertEquals(calls.filter((c) => c.startsWith('schedule')).length, 1);   // no tail/time lookups for later days
});

Deno.test('pickTrip: the trip around our check-in, never a surname-only match', () => {
  const trips: Trip[] = [
    { last: 'SMITH', first: 'JOHN', dep: '2025-11-01', depTime: '', ret: '2025-11-08', retTime: '' },
    { last: 'SMITH', first: 'JOHN', dep: '2026-11-01', depTime: '', ret: '2026-11-08', retTime: '' },
    { last: 'SMITH', first: 'MARY', dep: '2026-11-01', depTime: '', ret: '2026-11-05', retTime: '' },
  ];
  assertEquals(pickTrip(car(1, 'JON SMITH', null, { checkin: '2026-10-31' }), trips, '2026-11-06')?.ret, '2026-11-08');
  assertEquals(pickTrip(car(1, 'PAUL SMITH', null), trips, '2026-11-06'), null);
});

Deno.test('Ascend flights are the 4-digit 9xxx numbers', () => {
  // owner 2026-11-12: 9218 and 9371 (8:30 to Great Harbour) are Ascend; 954 (ELH) and 7524 are regular Makers
  assertEquals(['9948', '9949', '9218', '9219', '9371', '954', '7524', '881', '99', '99999'].map(isAscendFlight),
    [true, true, true, true, true, false, false, false, false, false]);
});

Deno.test('Return Date Follow-Up guest (NO DATE) flying out of FXE that day is reported', async () => {
  const suite = {
    schedule: async () => [{ date: '11/07/2026', dep: '06:45', arr: '07:30', flight: '881', from: 'FXE', to: 'ASD', tail: 'N310CH' }],
    passengers: async (_d: string, dir: { to?: string; from?: string }) => dir.from === 'FXE'
      ? [{ date: '11/7/2026', flight: '881', from: 'FXE', to: 'ASD', last: 'FRITEST', first: 'LUCY', retDate: '' }] : [],
    trips: async () => [],
  };
  const pool = [{ id: 900, ticket: '0812-15', name: 'LUCY FRITEST', ret: null, status: 'NO DATE', return_flight: null, departure_time: null, return_operator: 'MAKERS' }];
  // deno-lint-ignore no-explicit-any
  const r = await runSync(suite as any, { date: '2026-11-07', today: '2026-11-06', pool: pool as any, feedback: [] });
  assertEquals(r.followup_seen.map((f) => `${f.system_name} ${f.direction} ${f.flight} ${f.route} ${f.time}`), ['LUCY FRITEST out 881 FXE-ASD 06:45']);
});

Deno.test('check-in name list: everyone leaving FXE, first + last, once per flight, with time and destination', async () => {
  const suite = {
    schedule: async () => [{ date: '11/07/2026', dep: '08:00', arr: '09:00', flight: '2404', from: 'FXE', to: 'COX', tail: 'N208JH' }],
    passengers: async (_d: string, dir: { to?: string; from?: string }) => dir.from === 'FXE'
      ? [{ date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: 'Augtest', first: 'Pedro', retDate: '' },
         { date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: 'AUGTEST', first: 'PEDRO', retDate: '' },
         { date: '11/7/2026', flight: '2404', from: 'FXE', to: 'COX', last: "O'Neil", first: 'Mary Ann', retDate: '' }] : [],
    trips: async () => [],
  };
  const r = await runSync(suite, { date: '2026-11-07', today: '2026-11-06', pool: [], feedback: [] });
  assertEquals(r.names, [{ name: 'PEDRO AUGTEST', flight: '2404', time: '08:00', dest: 'COX', tail: 'N208JH', hide_time: '08:00' }, { name: "MARY ANN O'NEIL", flight: '2404', time: '08:00', dest: 'COX', tail: 'N208JH', hide_time: '08:00' }]);
});

// v2-C 2026-12-09 — synthetic names only.
Deno.test('check-in names: accents are letters (JOSÉ → JOSE, not JOS), curly apostrophe kept', () => {
  assertEquals(paxName('José', "D’Amostra"), "JOSE D'AMOSTRA");
  assertEquals(paxName('Zoë Ana', 'Müller-Ñandú'), 'ZOE ANA MULLER-NANDU');
  assertEquals(paxName('Ana', 'Exemplo Jr.'), 'ANA EXEMPLO JR');
});

Deno.test('check-in names: the plane of that person\'s leg; two planes under one number = time unsure, never the first leg; hidden after the LAST possible leg', () => {
  const L = [
    { date: '12/10/2026', dep: '06:45', arr: '07:40', flight: '701', from: 'FXE', to: 'MHH', tail: 'N146WM' },
    { date: '12/10/2026', dep: '09:30', arr: '10:20', flight: '702', from: 'FXE', to: 'TCB', tail: 'N740RV' },
    { date: '12/10/2026', dep: '11:00', arr: '11:50', flight: '702', from: 'FXE', to: 'TCB', tail: 'N821DD' },
  ];
  const pax = (first: string, last: string, flight: string, to: string) => ({ date: '12/10/2026', flight, from: 'FXE', to, last, first, retDate: '' });
  const n = namesOf(L, [pax('Alice', 'Exemplo', '701', 'MHH'), pax('William', 'Testwell', '702', 'TCB'), pax('Nobody', 'Ghost', '999', 'COX'), pax('Cher', '', '701', 'MHH')]);
  assertEquals(n, [
    { name: 'ALICE EXEMPLO', flight: '701', time: '06:45', dest: 'MHH', tail: 'N146WM', hide_time: '06:45' },
    { name: 'WILLIAM TESTWELL', flight: '702', time: '', dest: 'TCB', tail: '', hide_time: '11:00' },
  ]);
});

Deno.test('check-in names: the island they end at (FXE → ELH → TYM shows TYM)', () => {
  const L = [{ date: '12/10/2026', dep: '08:00', arr: '09:00', flight: '3225', from: 'FXE', to: 'ELH', tail: 'N512DH' }];
  const out = [{ date: '12/10/2026', flight: '3225', from: 'FXE', to: 'ELH', last: 'Fakerson', first: 'John', retDate: '' }];
  const isl = [{ date: '12/10/2026', flight: '3225', from: 'ELH', to: 'TYM', last: 'Fakerson', first: 'John', retDate: '' }];
  assertEquals(namesOf(L, out, isl)[0].dest, 'TYM');
  assertEquals(namesOf(L, out)[0].dest, 'ELH');
});

Deno.test('live reading returns the check-in names too (no extra Makers read)', async () => {
  let reads = 0;
  const suite = {
    schedule: async () => { reads++; return [{ date: '12/10/2026', dep: '06:45', arr: '07:40', flight: '701', from: 'FXE', to: 'MHH', tail: 'N146WM' }]; },
    passengers: async (_d: string, dir: { to?: string; from?: string }) => { reads++; return dir.from === 'FXE'
      ? [{ date: '12/10/2026', flight: '701', from: 'FXE', to: 'MHH', last: 'Exemplo', first: 'Alice', retDate: '' }] : []; },
    trips: async () => [],
  };
  // deno-lint-ignore no-explicit-any
  const r = await runLive(suite as any, { date: '2026-12-10', pool: [], feedback: [] });
  assertEquals(r.names, [{ name: 'ALICE EXEMPLO', flight: '701', time: '06:45', dest: 'MHH', tail: 'N146WM', hide_time: '06:45' }]);
  assertEquals(reads, 3);
});

Deno.test('pets are not passengers (owner 2026-11-07: dog, cat, bird, parrot, parakeet…)', async () => {
  const { isPetRow } = await import('./sync.ts');
  for (const r of [{ last: 'PET', first: 'SAMPLE' }, { last: 'PET', first: 'DOG TESTOWITZ' }, { last: 'PET', first: 'DOGV TESTOR' }, { last: 'Pet', first: 'sample' },
    { last: 'TESTOWITZ', first: 'DOG' }, { last: 'SMITH', first: 'PARROT' }, { last: 'CAT', first: 'MILO' }, { last: 'PARAKEET', first: 'KIWI' }]) {
    if (!isPetRow(r)) throw new Error('should be a pet: ' + JSON.stringify(r));
  }
  for (const r of [{ last: 'PETERSAMPLE', first: 'ANNA' }, { last: 'SAMPLE', first: 'PETER' }, { last: 'CATSAMPLE', first: 'LUCA' }, { last: 'BIRDSAMPLE', first: 'JOHN' }, { last: 'DOGSAMPLE', first: 'SAM' }, { last: 'PETTEST', first: 'NORA' }]) {
    if (isPetRow(r)) throw new Error('should be a person: ' + JSON.stringify(r));
  }
});

Deno.test('day trip only when also booked on a flight back to FXE the same day (owner 2026-11-07)', async () => {
  const back: PaxRow = { date: '11/7/2026', flight: '954', from: 'ELH', to: 'FXE', last: 'R1', first: 'A', retDate: '' };
  const suite: SuiteLike = {
    schedule: async (mdy) => mdy === '11/7/2026' ? LEGS : [],
    passengers: async (mdy, d) => mdy !== '11/7/2026' ? [] : d.to ? [...IN, back] : OUT,
    trips: async () => [],
  };
  const r = await runSync(suite, { date: '2026-11-07', today: '2026-11-06', feedback: [], pool: [] });
  assertEquals(r.outbound[0].day_trips, 1);
});

// Owner 2026-11-12: a relative on the manifest, our car is another person with the same last name (synthetic names).
Deno.test('same last name: checked in Makers before it is shown (when, which flight, together?)', async () => {
  const SAMPLE: PaxRow[] = [
    { date: '11/8/2026', flight: '1533', from: 'FXE', to: 'GHC', last: 'SAMPLE', first: 'WILLIAM', retDate: '11/14/2026' },
    { date: '11/8/2026', flight: '1533', from: 'FXE', to: 'GHC', last: 'SAMPLE', first: 'TANYA', retDate: '11/14/2026' },
    { date: '11/9/2026', flight: '1533', from: 'FXE', to: 'GHC', last: 'SAMPLE', first: 'VERONICA', retDate: '11/12/2026' },
    { date: '11/12/2026', flight: '1534', from: 'GHC', to: 'FXE', last: 'SAMPLE', first: 'VERONICA', retDate: '' },
    { date: '11/14/2026', flight: '2113', from: 'GHC', to: 'FXE', last: 'SAMPLE', first: 'WILLIAM', retDate: '' },
    { date: '11/14/2026', flight: '2113', from: 'GHC', to: 'FXE', last: 'PET', first: 'SAMPLE', retDate: '' },
  ];
  const legs: Leg[] = [{ date: '11/12/2026', dep: '10:00', arr: '11:00', flight: '1534', from: 'GHC', to: 'FXE', tail: 'N740RV' }];
  const calls: string[] = [];
  const s: SuiteLike = {
    schedule: async (mdy) => mdy === '11/12/2026' ? legs : [],
    passengers: async (mdy, d) => mdy === '11/12/2026' && d.to ? [SAMPLE[3]] : [],
    trips: async () => [],
    passengersByLast: async (last, a, b) => { calls.push(`last ${last} ${a} ${b}`); return SAMPLE.filter((r) => r.last === last); },
  };
  const run = (together: boolean) => runSync(s, { date: '2026-11-12', today: '2026-11-11', feedback: [],
    pool: [car(7, together ? 'VERA SAMPLE' : 'WILLIAM SAMPLE', '11/14/2026', { checkin: together ? '2026-11-09' : '2026-11-08' })] });
  const r = await run(false);
  const m = r.match.matches.find((x) => x.passenger_id === 7) as unknown as { kind: string; check: Record<string, unknown> };
  assertEquals(m.kind, 'surname_only');
  assertEquals(m.check, {
    car_out: { date: '2026-11-08', flight: '1533', route: 'FXE-GHC' }, car_back: { date: '2026-11-14', flight: '2113', route: 'GHC-FXE' },
    other_out: { date: '2026-11-09', flight: '1533', route: 'FXE-GHC' }, other_back: { date: '2026-11-12', flight: '1534', route: 'GHC-FXE' },
    together: false,
  });
  // 1st: the pair check; 2nd: View Reservation found nothing for William, so the flight list is the second try
  assertEquals(calls, ['last SAMPLE 9/24/2026 11/21/2026', 'last SAMPLE 11/3/2026 3/11/2027']);
  assertEquals(r.not_found, 0);          // William found: out 11/8, back 11/14 = our date → nothing to show
  assertEquals(r.date_diffs, []);
});

// Owner 2026-11-12: View Reservation stops at 50 reservations (oldest first) → a common last name was "not found".
Deno.test('not found in View Reservation (50-row cap): the flight list by last name is the second try', async () => {
  const old: Trip[] = Array.from({ length: 50 }, (_, i) => ({ last: 'SMITH', first: 'JOHN', dep: `2019-01-${String(i % 28 + 1).padStart(2, '0')}`, depTime: '', ret: '', retTime: '' }));
  const FL: PaxRow[] = [
    { date: '11/5/2026', flight: '516', from: 'FXE', to: 'COX', last: 'SMITH', first: 'JOHN', retDate: '11/18/2026' },
    { date: '11/5/2026', flight: '516', from: 'FXE', to: 'COX', last: 'SMITH', first: 'MARY', retDate: '11/18/2026' },
    { date: '11/1/2026', flight: '123', from: 'FXE', to: 'TYM', last: 'SMITH', first: 'PAUL', retDate: '' },
    { date: '11/16/2026', flight: '124', from: 'TYM', to: 'FXE', last: 'SMITH', first: 'PAUL', retDate: '' },
  ];
  const calls: string[] = [];
  const s: SuiteLike = {
    schedule: async () => [], passengers: async () => [],
    trips: async (last) => { calls.push('trips ' + last); return last === 'SMITH' ? old : []; },
    passengersByLast: async (last, a, b) => { calls.push(`last ${last} ${a} ${b}`); return FL.filter((r) => r.last === last); },
  };
  const r = await runSync(s, { date: '2026-11-12', today: '2026-11-11', feedback: [], pool: [
    car(1, 'JOHN SMITH', '11/20/2026', { checkin: '2026-11-05' }),   // Makers says 11/18 → date diff
    car(2, 'PAUL SMITH', null),                                     // no check-in day, no Return Date → next flight back (11/16)
    car(3, 'KATE SMITH', '11/20/2026', { checkin: '2026-11-05' }),  // not on any flight → still not found
    car(4, 'JOHN SMITH', '11/20/2026', { checkin: '2026-10-01' }),  // flight is 35 days away from the check-in → not found
  ] });
  assertEquals(r.date_diffs.map((d) => [d.passenger_id, d.makers]), [[2, '2026-11-16'], [1, '2026-11-18']]);
  assertEquals(r.not_found_list.map((x) => x.passenger_id), [3, 4]);
  assertEquals(calls.filter((c) => c.startsWith('last')).length, 4);
  assertEquals(calls[1], 'last SMITH 10/31/2026 3/11/2027');
});

// Owner 2026-11-12 (SANTIAGO ALVTEST): Makers showed Return = the departure day on a booking with no return yet;
// the robot said "return 11/12", staff moved our 11/15 to today, and he was on no flight back.
Deno.test('a same-day Makers return counts only when the person is on a flight landing at FXE that day', async () => {
  const TR: Record<string, Trip[]> = {
    ALVTEST: [{ last: 'ALVTEST', first: 'SANTIAGO', dep: '2026-11-12', depTime: '07:30', ret: '2026-11-12', retTime: '' }],
    DAYTEST: [{ last: 'DAYTEST', first: 'DAN', dep: '2026-11-12', depTime: '06:45', ret: '2026-11-12', retTime: '17:00' }],
  };
  const IN12: PaxRow[] = [{ date: '11/12/2026', flight: '1538', from: 'GHC', to: 'FXE', last: 'DAYTEST', first: 'DAN', retDate: '' }];
  const s: SuiteLike = {
    schedule: async () => [], trips: async (last) => TR[last] || [],
    passengers: async (mdy, d) => (mdy === '11/12/2026' && d.to ? IN12 : []),
  };
  const r = await runSync(s, { date: '2026-11-13', today: '2026-11-12', feedback: [], pool: [
    car(1, 'SANTIAGO ALVTEST', '11/15/2026', { checkin: '2026-11-12' }),
    car(2, 'DAN DAYTEST', '11/14/2026', { checkin: '2026-11-12' }),
  ] });
  assertEquals(r.date_diffs.map((d) => [d.system_name, d.makers]), [['DAN DAYTEST', '2026-11-12']]);   // real day trip: back on #1538
  assertEquals(r.no_return.map((x) => x.system_name), ['SANTIAGO ALVTEST']);                        // no flight back → no return booked
  // the real case: two bookings — first leg one-way (Return = 11/12), the other with the return on 11/15
  TR.ALVTEST.push({ last: 'ALVTEST', first: 'SANTIAGO', dep: '2026-11-12', depTime: '07:30', ret: '2026-11-15', retTime: '12:00' });
  const r2 = await runSync(s, { date: '2026-11-13', today: '2026-11-12', feedback: [], pool: [car(1, 'SANTIAGO ALVTEST', '11/12/2026', { checkin: '2026-11-12' })] });
  assertEquals(r2.date_diffs.map((d) => [d.system_name, d.makers]), [['SANTIAGO ALVTEST', '2026-11-15']]);
  assertEquals(r2.no_return, []);
  // flight list (second try): Return Date = departure day, real flight back on 11/15 → 11/15
  // the real Makers rows (11/12): 2112 FXE-SAQ (two bookings: Return 11/12 and 11/15), SAQ-TYM, back 11/15 #1534
  const FL: PaxRow[] = [
    { date: '11/12/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'ALVTEST', first: 'SANTIAGO', retDate: '11/12/2026' },
    { date: '11/12/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'ALVTEST', first: 'SANTIAGO', retDate: '11/15/2026' },
    { date: '11/12/2026', flight: '2112', from: 'SAQ', to: 'TYM', last: 'ALVTEST', first: 'SANTIAGO', retDate: '11/12/2026' },
    { date: '11/15/2026', flight: '1534', from: 'GHC', to: 'FXE', last: 'ALVTEST', first: 'SANTIAGO', retDate: '' },
  ];
  assertEquals(tripFromFlights(car(1, 'SANTIAGO ALVTEST', null, { checkin: '2026-11-12' }), FL, '2026-11-12')?.ret, '2026-11-15');
  assertEquals(tripFromFlights(car(1, 'SANTIAGO ALVTEST', null, { checkin: '2026-11-12' }), FL.slice(0, 1), '2026-11-12')?.ret, '');
  assertEquals(tripFromFlights(car(1, 'SANTIAGO ALVTEST', null, { checkin: '2026-11-12' }), FL.slice(0, 3), '2026-11-12')?.ret, '2026-11-15');   // the booking with the real return wins
});

// Owner 2026-11-19 (step 7): check-in return lookup — one search, only a real flight to FXE proves the return.
Deno.test('check-in return lookup: a real flight back to FXE, never the Return Date alone, never a pet', async () => {
  const rows: PaxRow[] = [
    { date: '11/19/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'MORGAN', first: 'CHRIS', retDate: '11/19/2026' },   // split booking: one-way leg
    { date: '11/19/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'MORGAN', first: 'CHRIS', retDate: '11/23/2026' },
    { date: '11/19/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'PET', first: 'MORGAN', retDate: '' },
    { date: '11/19/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'MORGAN', first: 'DANA', retDate: '11/30/2026' },     // other person
    { date: '11/23/2026', flight: '1534', from: 'GHC', to: 'FXE', last: 'MORGAN', first: 'CHRIS', retDate: '' },
    { date: '11/30/2026', flight: '1537', from: 'GHC', to: 'FXE', last: 'MORGAN', first: 'DANA', retDate: '' },
  ];
  const calls: string[] = [];
  const s: SuiteLike = { ...fake(calls), passengersByLast: async (last, from, to) => { calls.push(`last ${last} ${from}-${to}`); return rows.filter((r) => r.last === last); } };
  assertEquals(await lookupReturn(s, 'CHRIS MORGAN', '2026-11-19'), { state: 'found', ret: '2026-11-23', flight: '1534', route: 'GHC-FXE', out_date: '2026-11-19' });
  assertEquals(calls, ['last MORGAN 11/14/2026-3/19/2027']);   // ONE read-only search
  assertEquals((await lookupReturn(s, 'DANA MORGAN', '2026-11-19')) as unknown, { state: 'found', ret: '2026-11-30', flight: '1537', route: 'GHC-FXE', out_date: '2026-11-19' });
  // Booked return but no flight back yet: not a return (staff ask the guest); the booked date is only a hint.
  const noBack: SuiteLike = { ...s, passengersByLast: async () => rows.slice(0, 2) };
  assertEquals(await lookupReturn(noBack, 'CHRIS MORGAN', '2026-11-19'), { state: 'no_return', booked: '2026-11-23', out_date: '2026-11-19' });
  // One-way leg only (Return = departure day): no hint at all.
  const oneWay: SuiteLike = { ...s, passengersByLast: async () => rows.slice(0, 1) };
  assertEquals(await lookupReturn(oneWay, 'CHRIS MORGAN', '2026-11-19'), { state: 'no_return', booked: null, out_date: '2026-11-19' });
  // Not flying out around today, a single name, or a pet: not found.
  assertEquals(await lookupReturn(s, 'CHRIS MORGAN', '2026-12-20'), { state: 'not_found' });
  assertEquals(await lookupReturn(s, 'MORGAN', '2026-11-19'), { state: 'not_found' });
  // Same-day day trip: a later flight back to FXE the same day counts.
  const day: SuiteLike = { ...s, passengersByLast: async () => [
    { date: '11/19/2026', flight: '123', from: 'FXE', to: 'RSD', last: 'MORGAN', first: 'CHRIS', retDate: '11/19/2026' },
    { date: '11/19/2026', flight: '954', from: 'ELH', to: 'FXE', last: 'MORGAN', first: 'CHRIS', retDate: '' },
  ] };
  // No times in the flight list: a same-day flight to FXE may be the MORNING arrival (landed 9 AM, left at noon),
  // so it is only a hint — never a filled return.
  assertEquals(await lookupReturn(day, 'CHRIS MORGAN', '2026-11-19'), { state: 'no_return', booked: '2026-11-19', out_date: '2026-11-19', same_day: true });
  const morning: SuiteLike = { ...s, passengersByLast: async () => [
    { date: '11/19/2026', flight: '2407', from: 'COX', to: 'FXE', last: 'MORGAN', first: 'CHRIS', retDate: '' },     // arrived 9 AM
    { date: '11/19/2026', flight: '516', from: 'FXE', to: 'COX', last: 'MORGAN', first: 'CHRIS', retDate: '' },       // left at noon
  ] };
  assertEquals(await lookupReturn(morning, 'CHRIS MORGAN', '2026-11-19'), { state: 'no_return', booked: '2026-11-19', out_date: '2026-11-19', same_day: true });
  // Accents (JOSÉ): the name still matches.
  const acc: SuiteLike = { ...s, passengersByLast: async () => [
    { date: '11/19/2026', flight: '2112', from: 'FXE', to: 'SAQ', last: 'PEREZ', first: 'JOSE', retDate: '' },
    { date: '11/22/2026', flight: '1534', from: 'GHC', to: 'FXE', last: 'PEREZ', first: 'JOSE', retDate: '' },
  ] };
  assertEquals((await lookupReturn(acc, 'JOSÉ PÉREZ', '2026-11-19')).state, 'found');
});

// Owner 2026-11-20 (RODERICK CIFTEST 1120-3): Makers' last-name search is exact; "CIFTEST III" is found by the suffix retry.
Deno.test('check-in return lookup: surname with JR / III on the booking', async () => {
  const rows: PaxRow[] = [
    { date: '11/20/2026', flight: '3225', from: 'FXE', to: 'ELH', last: 'CIFTEST III', first: 'RODERICK', retDate: '11/20/2026' },
    { date: '11/20/2026', flight: '3225', from: 'ELH', to: 'TYM', last: 'CIFTEST III', first: 'RODERICK', retDate: '' },
    { date: '11/22/2026', flight: '517', from: 'TYM', to: 'FXE', last: 'CIFTEST III', first: 'RODERICK', retDate: '' },
  ];
  const calls: string[] = [];
  const s: SuiteLike = { ...fake(calls), passengersByLast: async (last) => { calls.push(last); return rows.filter((r) => r.last === last); } };
  assertEquals(await lookupReturn(s, 'RODERICK CIFTEST', '2026-11-20'), { state: 'found', ret: '2026-11-22', flight: '517', route: 'TYM-FXE', out_date: '2026-11-20' });
  assertEquals(calls, ['CIFTEST', 'CIFTEST JR', 'CIFTEST III']);
  calls.length = 0;
  assertEquals(await lookupReturn(s, 'JOHN NOBODY', '2026-11-20'), { state: 'not_found' });
  assertEquals(calls.length, 6);   // plain + 5 suffixes, then stops
});

// Owner 2026-11-30 (real 11/25 #3225): the Passenger Flight List has one row per LEG — FXE→ELH for everyone, then
// ELH→TYM for those who stay on board. Departures must count the island they end at (Staniel Cay), not the stop.
Deno.test('departures count the final island, following the same person leg by leg', async () => {
  const legs: Leg[] = [
    { date: '11/25/2026', dep: '06:45', arr: '07:40', flight: '3225', from: 'FXE', to: 'ELH', tail: 'N821DD' },
    { date: '11/25/2026', dep: '08:00', arr: '08:40', flight: '3225', from: 'ELH', to: 'TYM', tail: 'N821DD' },
  ];
  const row = (flight: string, from: string, to: string, last: string): PaxRow => ({ date: '11/25/2026', flight, from, to, last, first: 'X', retDate: '' });
  const out = [row('3225', 'FXE', 'ELH', 'E1'), row('3225', 'FXE', 'ELH', 'T1'), row('3225', 'FXE', 'ELH', 'T2'), row('3225', 'FXE', 'ELH', 'D1')];
  const all = [...out, row('3225', 'ELH', 'TYM', 'T1'), row('3225', 'ELH', 'TYM', 'T2'),
    row('954', 'ELH', 'FXE', 'D1'),                          // day trip back to FXE: stays ELH
    row('3225', 'ELH', 'TYM', 'OTHER')];                     // boarded at ELH: not one of ours
  const base = { schedule: async () => legs, passengers: async (_m: string, d: { to?: string }) => d.to ? [] : out, trips: async () => [] };
  const r = await runSync({ ...base, passengersRange: async () => all }, { date: '2026-11-25', today: '2026-11-24', feedback: [], pool: [] });
  assertEquals(r.outbound[0].route, 'FXE-ELH');
  assertEquals(r.outbound[0].dests, [{ to: 'ELH', pax: 2 }, { to: 'TYM', pax: 2 }]);
  // no range reader (older suite) or a failed read: first stop, as before
  const r2 = await runSync(base, { date: '2026-11-25', today: '2026-11-24', feedback: [], pool: [] });
  assertEquals(r2.outbound[0].dests, [{ to: 'ELH', pax: 4 }]);
  const r3 = await runSync({ ...base, passengersRange: async () => { throw new Error('x'); } }, { date: '2026-11-25', today: '2026-11-24', feedback: [], pool: [] });
  assertEquals(r3.outbound[0].dests, [{ to: 'ELH', pax: 4 }]);
  assertEquals(r3.warnings.includes('final destinations not read (first stop shown)'), true);
});

// Owner 2026-12-08 ("mudou o voo mas nao falou pra quando"): a guest who left their flight — the next flight of
// that person landing at FXE, from today on. One read-only search; pets and other people never count.
Deno.test('next landing after a guest leaves their flight: first real flight to FXE from today', async () => {
  const rows: PaxRow[] = [
    { date: '12/05/2026', flight: '2112', from: 'FXE', to: 'TYM', last: 'AMBTEST', first: 'DAVID', retDate: '12/09/2026' },   // the flight out (past)
    { date: '12/11/2026', flight: '954', from: 'TYM', to: 'FXE', last: 'AMBTEST', first: 'DAVID', retDate: '' },
    { date: '12/10/2026', flight: '412', from: 'ASD', to: 'FXE', last: 'AMBTEST', first: 'PET', retDate: '' },              // a pet
    { date: '12/10/2026', flight: '412', from: 'ASD', to: 'FXE', last: 'AMBTEST', first: 'LINDA', retDate: '' },            // other person
    { date: '12/12/2026', flight: '960', from: 'TYM', to: 'FXE', last: 'AMBTEST', first: 'DAVID', retDate: '' },
  ];
  const calls: string[] = [];
  const s: SuiteLike = { ...fake(calls), passengersByLast: async (last, from, to) => { calls.push(`last ${last} ${from}-${to}`); return rows.filter((r) => r.last === last); } };
  assertEquals(await lookupNextLanding(s, 'DAVID AMBTEST', '2026-12-08'), { date: '2026-12-11', flight: '954', route: 'TYM-FXE' });
  assertEquals(calls, ['last AMBTEST 12/8/2026-4/7/2027']);   // ONE read-only search
  assertEquals(await lookupNextLanding(s, 'DAVID AMBTEST', '2026-12-13'), null);   // nothing left: cancelled?
  assertEquals(await lookupNextLanding(s, 'AMBTEST', '2026-12-08'), undefined);   // a single name: no search
});

// Pós-crítica C #2 — synthetic names only. A frequent flyer: out 12/06, back 12/08, out again 12/10, back 12/12.
Deno.test('return lookup: the trip of the flight picked (out_date), never the last trip that already came back', async () => {
  const row = (date: string, flight: string, from: string, to: string) => ({ date, flight, from, to, last: 'FREQUENTE', first: 'PAULA', retDate: '' });
  const rows = [row('12/6/2026', '701', 'FXE', 'MHH'), row('12/8/2026', '702', 'MHH', 'FXE'), row('12/10/2026', '701', 'FXE', 'MHH'), row('12/12/2026', '702', 'MHH', 'FXE')];
  // deno-lint-ignore no-explicit-any
  const s: any = { schedule: async () => [], passengers: async () => [], trips: async () => [], passengersByLast: async () => rows };
  assertEquals((await lookupReturn(s, 'PAULA FREQUENTE', '2026-12-09')).state === 'found' && (await lookupReturn(s, 'PAULA FREQUENTE', '2026-12-09') as { ret: string }).ret, '2026-12-08');
  assertEquals(await lookupReturn(s, 'PAULA FREQUENTE', '2026-12-09', '2026-12-10'), { state: 'found', ret: '2026-12-12', flight: '702', route: 'MHH-FXE', out_date: '2026-12-10' });
  assertEquals(await lookupReturn(s, 'PAULA FREQUENTE', '2026-12-09', '2026-12-11'), { state: 'not_found' });
  assertEquals((await lookupReturn(s, 'PAULA FREQUENTE', '2026-12-09', '2027-01-30') as { ret: string }).ret, '2026-12-08');   // out of range = ignored
});
