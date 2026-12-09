import { assertEquals } from 'jsr:@std/assert@1';
import { buildSlips, dueJob, eposXml, keepFor, printRequestInfo } from './slips.ts';

const pax = [
  { id: 1, name: 'mark burtest', return_flight: 'RV', departure_time: '11:00' },
  { id: 2, name: 'JOSEPH MCTEST', return_flight: 'RV', departure_time: '11:00' },
  { id: 3, name: 'JAYSON COLE', return_flight: 'WM', departure_time: '' },
  { id: 4, name: 'EARLY BIRD', return_flight: 'CH', departure_time: '09:15' },
  { id: 5, name: 'NO FLIGHT YET', return_flight: '', departure_time: '' },
];
const matches = [
  { passenger_id: 1, registration: 'N740RV', flight_number: '1534', arrival_time: '11:00', kind: 'exact' },
  { passenger_id: 2, registration: 'N740RV', flight_number: '1534', arrival_time: '11:00', kind: 'exact' },
  { passenger_id: 3, registration: 'N146WM', flight_number: '27', arrival_time: '11:00', kind: 'exact' },
  { passenger_id: 5, registration: 'NXXX', flight_number: '1', arrival_time: '08:00', kind: 'surname_only' },
];

Deno.test('am keeps everything, grouped by flight, sorted by time', () => {
  const s = buildSlips(pax, matches, keepFor('am'));
  assertEquals(s.map((x) => [x.flight, x.time, x.names]), [
    ['CH', '09:15', ['EARLY BIRD']],
    ['N146WM #27', '11:00', ['JAYSON COLE']],
    ['N740RV #1534', '11:00', ['JOSEPH MCTEST', 'MARK BURTEST']],
    ['NO FLIGHT', '', ['NO FLIGHT YET']],
  ]);
});
Deno.test('pm keeps known arrivals up to 1 PM (surname-only match ignored)', () => {
  const s = buildSlips([...pax, { id: 6, name: 'LATE ONE', return_flight: 'RV', departure_time: '13:01' }, { id: 7, name: 'ONE PM', return_flight: 'JH', departure_time: '13:00' }], matches, keepFor('pm'));
  assertEquals(s.map((x) => x.ids), [[4], [3], [1, 2], [7]]);
});
Deno.test('due windows', () => {
  assertEquals(dueJob('2026-11-27', '2026-11-28', 7), null);
  assertEquals(dueJob('2026-11-27', '2026-11-28', 8)?.key, 'am-2026-11-27');
  assertEquals(dueJob('2026-11-27', '2026-11-28', 12), null);
  assertEquals(dueJob('2026-11-27', '2026-11-28', 14)?.key, 'pm-2026-11-28');
  assertEquals(dueJob('2026-11-27', '2026-11-28', 20), null);
});
Deno.test('xml escapes names and has one cut per flight', () => {
  const s = buildSlips([{ id: 9, name: 'A & <B>', departure_time: '12:00', return_flight: 'RV' }], [], keepFor('am'));
  const x = printRequestInfo(eposXml(s, 'Fri 11/27', 'Printed'), 'am-2026-11-27~1');
  assertEquals(x.includes('A &amp; &lt;B&gt;'), true);
  assertEquals((x.match(/<cut /g) || []).length, 1);
  assertEquals(x.includes('<printjobid>am-2026-11-27~1</printjobid>'), true);
});

Deno.test('only Hangar 19 returns go on the slip', () => {
  const pax = [
    { id: 1, name: 'Ken Morgan', return_operator: 'ASCEND', departure_time: '14:00', return_flight: 'XX' },
    { id: 2, name: 'Mike Pace', return_operator: 'MAKERS', delivery_at_customs: true, departure_time: '14:00', return_flight: 'XX' },
    { id: 3, name: 'Ann Hangar', return_operator: 'MAKERS', delivery_at_customs: false, departure_time: '14:00', return_flight: 'XX' },
    { id: 4, name: 'Oscar Other', return_operator: 'OTHER', departure_time: '14:00', return_flight: 'XX' },
    { id: 5, name: 'Nora Notback', return_operator: 'MAKERS', not_returning_with_makers_air: true, departure_time: '14:00', return_flight: 'XX' },
    { id: 6, name: 'Nell Null', departure_time: '14:00', return_flight: 'XX' },
  ];
  const s = buildSlips(pax, [], () => true);
  const names = s[0].names;
  if (JSON.stringify(names) !== JSON.stringify(['ANN HANGAR', 'NELL NULL'])) throw new Error(JSON.stringify(names));
  if (buildSlips(pax.slice(0, 2), [], () => true).length !== 0) throw new Error('customs-only flight should print nothing');
});

Deno.test('every slip starts with the small AirValet logo (owner 2026-12-08)', () => {
  const s = buildSlips([{ id: 1, name: 'A B', return_flight: 'RV', departure_time: '11:00' }, { id: 2, name: 'C D', return_flight: 'WM', departure_time: '12:00' }], [], keepFor('am'));
  const x = eposXml(s, 'Wed 12/09', 'Printed');
  const imgs = x.match(/<image width="232" height="39" color="color_1" mode="mono">[A-Za-z0-9+/=]+<\/image>/g) || [];
  if (imgs.length !== 2) throw new Error('expected one logo per slip, got ' + imgs.length);
  if (x.indexOf('<image') > x.indexOf('RV')) throw new Error('logo must come before the flight');
});
