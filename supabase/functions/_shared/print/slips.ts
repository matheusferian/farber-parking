// Thermal slips for the Makers manifest (owner 2026-11-27): one slip per flight, printed by the Epson
// TM-m30II itself through Server Direct Print (the printer asks printer-poll every few seconds).
//   8 AM  → today's cars not printed the day before (flights after 1 PM, or changed since)
//   2 PM  → tomorrow's cars on flights landing up to 1 PM (owner 2026-11-27: "voos de amanhã até 13 hrs")
// Only name, flight and arrival time are printed.

export type Pax = { id: number; name: string; return_flight?: string | null; departure_time?: string | null;
  return_operator?: string | null; delivery_at_customs?: boolean | null; not_returning_with_makers_air?: boolean | null };

// Only cars picked up at Hangar 19 go on the slips (owner 12/02: "só quem for
// voltar pro hangar 19"): Makers returns without a Customs exception. Ascend,
// Other, Customs exceptions and guests not flying back with Makers are left off.
export const backToHangar19 = (p: Pax) => String(p.return_operator || 'MAKERS').toUpperCase() === 'MAKERS'
  && p.delivery_at_customs !== true && p.not_returning_with_makers_air !== true;
export type Match = { passenger_id: number; registration?: string | null; flight_number?: string | null; arrival_time?: string | null; kind?: string };
export type Slip = { flight: string; time: string; names: string[]; ids: number[] };

const hhmm = (t?: string | null) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
export const ampm = (t: string) => {
  const m = t.match(/^(\d{2}):(\d{2})$/); if (!m) return '';
  const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

// Groups the cars by flight, ordered by arrival time. `keep(time)` picks which arrivals go on this print.
export function buildSlips(pax: Pax[], matches: Match[], keep: (time: string) => boolean): Slip[] {
  const byId = new Map<number, Match>();
  for (const m of matches) if (m && m.passenger_id && m.kind !== 'surname_only') byId.set(m.passenger_id, m);
  const groups = new Map<string, Slip>();
  for (const p of pax) {
    if (!backToHangar19(p)) continue;
    const m = byId.get(p.id);
    const time = hhmm(m?.arrival_time) || hhmm(p.departure_time);
    if (!keep(time)) continue;
    const tail = String(m?.registration || p.return_flight || '').trim().toUpperCase() || 'NO FLIGHT';
    const num = String(m?.flight_number || '').trim();
    const flight = num ? `${tail} #${num}` : tail;
    const key = `${time}|${flight}`;
    const g = groups.get(key) || { flight, time, names: [], ids: [] };
    g.names.push(String(p.name || '').trim().toUpperCase().slice(0, 40)); g.ids.push(p.id);
    groups.set(key, g);
  }
  const out = [...groups.values()];
  for (const g of out) g.names.sort();
  return out.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.flight.localeCompare(b.flight));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Owner 2026-12-08: the AirValet logo on top of every slip, small ("pode ser pequenininho").
// 1-bit raster of the approved lockup (Chave Alta), 232x39, row-major, MSB first, 1 = black.
export const LOGO_W = 232, LOGO_H = 39;
const LOGO_B64 = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AAAAAAAAAAAAAAAAAAAAAAAAPgAAAAAAAAAAAH4AAAAAAAAAAAAAAAAAAAAAAAA+AAAAAAAAAAAA/4AAAAAAAgAAAAAA+AAB8AAAAD4AAAAAAAAAAAD/4AAAAAADAAAAAAD8AAHwAAAAPgAAAAAAAAQAAf/wAAAAAAcAAB4AAHwAA/AAAAA+AAAAAAAAD4AB8/AAAAAAB4AAPgAAfAAD4AAAAD4AAAAADgAP4AHh8AAAAAAPgAA+AAB+AAfgAAAAPgAAAAA+AB/8A+HwAAAAAA/AAD4AAD4AB8AAAAA+AAAAAD4AH/8D8+AAAAAAH8AAPgAAPwAHwAAAAD4AAAAAPgA//+P/4AAAAAAf4AAAAAAfAA+AAAAAPgAAAAA+AB//+//AAAAAAD/gAAAAAB8AD4AAAAA+AAAAAD4AB////8AAAAAAP/AAAAAAD4AfgAAAAD4AAAAAPgAB////gAAAAAB/8AAAAA4PgB8AA/AAPgAPwAB+AAA///+AAAAAAH34AD4ffg/APwAf/j4+AH/4A//4AA///wAAAAAA/PgAPh/+B8A+AD///j4B//4D//gAAf//wAAAAAD4/AA+H/wH4D4A///+PgP//wP/+AAAf//wAAAAAfh8AD4f+APgfgH/H/4+B/x/gf/4AAAP//4AAAAB8H4APh/gA/B8AfgD/j4P4A/APgAAAAf//4AAAAPwPgA+H8AB8PwD8AH+Pg+AB+A+AAAAB///8AAAA+A/AD4fgAHw+AfgAP4+H4AD4D4AAAAP7//8AAAH4B8APh8AAPj4B8AAfj4fAAPwPgAAAA/j//8AAAf//4A+HwAA+fAHwAB+Ph8AAfA+AAAAD8B//wAAD///gD4fAAD58AeAAD4+P///8D4AAAAfwB//AAAP///APh8AAH/wD4AAPj4////wPgAAAB+AA/4AAB///8A+HwAAf+APgAA+Pj////A+AAAAP4AA/gAAH4AH4D4fAAA/4AeAAH4+H///8D4AAAA/AAAeAAA/AAPgPh8AAD/AB8AAfj4fAAAAPgAADj8AAAQAAD4AA/A+HwAAP8AH4AD+Ph8AAAA+AAAP/wAAAAAAfgAB8D4fAAAfgAPgAP4+D4AHAD4AAB/+AAAAAAB8AAH4Ph8AAB+AA/AB/j4PwA/APgAAH/4AAAAAAPwAAPg+HwAAD4AB/Af+PgfwH8A+AAAP/4AAAAAA+AAA+D4fAAAPAAD///4+A///gD4AAAH/4AAAAAD4AAB8Ph8AAAcAAH///j4B//8APgAAAH/gAAAAAfAAAHw+HwAABgAAP/9+PgD//AA+AAAAH8AAAAAB8AAAPj4fAAAGAAAH/Dw+AD/wAD4AAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const logoXml = () => `<text align="center"/><image width="${LOGO_W}" height="${LOGO_H}" color="color_1" mode="mono">${LOGO_B64}</image><feed line="1"/>`;

// ePOS-Print XML: one cut per flight. `day` like "Fri 11/27", `stamp` like "Printed 11/27 8:00 AM - AirValet by Farber Parking".
export function eposXml(slips: Slip[], day: string, stamp: string): string {
  const one = (s: Slip) => {
    const cars = `${s.names.length} ${s.names.length === 1 ? 'car' : 'cars'}`;
    const arr = s.time ? `Arrival time ${ampm(s.time)}` : 'Arrival time not set';
    return logoXml() + '<text align="center"/><text dw="true" dh="true" em="true"/>' + `<text>${esc(s.flight)}&#10;</text>`
      + '<text dw="false" dh="false" em="true"/>' + `<text>${esc(day)}&#10;${esc(arr)}   -   ${cars}&#10;&#10;</text>`
      + '<text align="left"/><text em="false" linespc="40"/>' + s.names.map((n) => `<text>${esc(n)}&#10;</text>`).join('')
      + '<text>&#10;</text><text align="center"/><text font="font_b"/>' + `<text>${esc(stamp)}&#10;</text>`
      + '<text font="font_a"/><feed line="3"/><cut type="feed"/>';
  };
  return '<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print"><text lang="en"/><text font="font_a"/>'
    + slips.map(one).join('') + '</epos-print>';
}

// Server Direct Print answer to a GetRequest.
export function printRequestInfo(epos: string, jobId: string): string {
  return '<?xml version="1.0" encoding="utf-8"?><PrintRequestInfo Version="2.00"><ePOSPrint><Parameter>'
    + `<devid>local_printer</devid><timeout>10000</timeout><printjobid>${esc(jobId)}</printjobid>`
    + `</Parameter><PrintData>${epos}</PrintData></ePOSPrint></PrintRequestInfo>`;
}

// Plain-text look of the slips (for previews and tests).
export function preview(slips: Slip[], day: string, stamp: string): string {
  return slips.map((s) => `${s.flight}\n${day}\n${s.time ? 'Arrival time ' + ampm(s.time) : 'Arrival time not set'}   -   ${s.names.length} ${s.names.length === 1 ? 'car' : 'cars'}\n\n${s.names.join('\n')}\n\n  ${stamp}`)
    .join('\n' + '-'.repeat(40) + '\n');
}

// Which print is due now (Fort Lauderdale clock). Returns null outside the windows.
export function dueJob(etDate: string, etTomorrow: string, hour: number): { key: string; date: string; kind: 'am' | 'pm' } | null {
  if (hour >= 8 && hour < 12) return { key: `am-${etDate}`, date: etDate, kind: 'am' };
  if (hour >= 14 && hour < 20) return { key: `pm-${etTomorrow}`, date: etTomorrow, kind: 'pm' };
  return null;
}
export const PM_UNTIL = '13:00';
export const keepFor = (kind: 'am' | 'pm') => (t: string) => kind === 'pm' ? (t !== '' && t <= PM_UNTIL) : true;
