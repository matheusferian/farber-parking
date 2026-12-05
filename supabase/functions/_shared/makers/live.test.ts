// deno test supabase/functions/_shared/makers/  — synthetic names only.
// Owner 2026-12-05: the live reading (every 5 min, today + tomorrow) gives the same departures and arrivals as the
// full run, with 4 read-only searches and no per-car return lookups.
import { assertEquals } from 'jsr:@std/assert@1';
import { runLive, runSync, type SuiteLike } from './sync.ts';
import type { Leg, PaxRow } from './suite.ts';

const LEGS: Leg[] = [
  { date: '12/07/2026', dep: '09:00', arr: '10:20', flight: '2407', from: 'COX', to: 'FXE', tail: 'N512DH' },
  { date: '12/07/2026', dep: '06:45', arr: '07:40', flight: '123', from: 'FXE', to: 'RSD', tail: 'N146WM' },
  { date: '12/07/2026', dep: '07:55', arr: '08:30', flight: '123', from: 'RSD', to: 'TYM', tail: 'N146WM' },
];
const IN: PaxRow[] = [{ date: '12/7/2026', flight: '2407', from: 'COX', to: 'FXE', last: 'GUEST', first: 'PAT', retDate: '' }];
const OUT: PaxRow[] = [
  { date: '12/7/2026', flight: '123', from: 'FXE', to: 'RSD', last: 'R1', first: 'A', retDate: '' },
  { date: '12/7/2026', flight: '123', from: 'FXE', to: 'RSD', last: 'T1', first: 'B', retDate: '' },
];
const RANGE: PaxRow[] = [{ date: '12/7/2026', flight: '123', from: 'RSD', to: 'TYM', last: 'T1', first: 'B', retDate: '' }];
function fake(calls: string[]): SuiteLike {
  return {
    schedule: async (mdy) => { calls.push('schedule'); return mdy === '12/7/2026' ? LEGS : []; },
    passengers: async (_m, d) => { calls.push(d.to ? 'to' : 'from'); return d.to ? IN : OUT; },
    passengersRange: async () => { calls.push('range'); return RANGE; },
    trips: async () => { calls.push('trips'); return []; },
  };
}
const pool = [{ id: 1, ticket: '1203-7', name: 'PAT GUEST', ret: '12/7/2026', status: 'PENDING', return_flight: null, departure_time: null, return_operator: 'MAKERS', checkin: '2026-12-03' }];

Deno.test('live reading: same departures/arrivals as the full run, 4 searches, no return lookups', async () => {
  const calls: string[] = [];
  const live = await runLive(fake(calls), { date: '2026-12-07', pool, feedback: [], keySecret: 's' });
  assertEquals(calls, ['schedule', 'to', 'from', 'range']);
  const full = await runSync(fake([]), { date: '2026-12-07', today: '2026-12-05', pool, feedback: [], keySecret: 's' });
  assertEquals(live.outbound, full.outbound);
  assertEquals(live.inbound, full.inbound);
  assertEquals(live.outbound[0].dests, [{ to: 'RSD', pax: 1 }, { to: 'TYM', pax: 1 }]);
  assertEquals(live.match.matches.map((m) => `${m.passenger_id} ${m.flight_number} ${m.arrival_time}`), ['1 2407 10:20']);
});
