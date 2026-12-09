// AirValet by Farber Parking — Developed by Matt Solutions. © 2026

// ── XSS HELPER ─────────────────────────────────────────────────
function escapeHTML(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── DATE HELPERS ───────────────────────────────────────────────
function getToday()    { var d=new Date(); d.setHours(0,0,0,0); return d; }
function getTomorrow() { var d=getToday(); d.setDate(d.getDate()+1); return d; }
function getTodayStr() { var d=getToday(); return (d.getMonth()+1)+'/'+d.getDate()+'/'+d.getFullYear(); }

function pd(s) {
  if (!s) return null;
  s = String(s).trim();
  if(s.toUpperCase()==='TODAY') { var _t=getToday(); return new Date(_t.getFullYear(),_t.getMonth(),_t.getDate()); }
  var p = s.split('/');
  if (p.length === 3) {
    var mo = parseInt(p[0],10), d = parseInt(p[1],10), y = parseInt(p[2],10);
    if (String(p[2]).length === 2) y += 2000;
    var dt = new Date(y, mo-1, d);
    return isNaN(dt.getTime()) ? null : dt;
  }
  var q = s.split('-');
  if (q.length === 3 && q[0].length === 4) return new Date(parseInt(q[0],10), parseInt(q[1],10)-1, parseInt(q[2],10));
  return null;
}
function sd(a,b) { return a&&b&&a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate(); }
// Owner 2026-12-08 (stress test iPad / iPhone): the list asks these for every car several times per redraw.
// The answer only depends on the text and on today's date, so it is remembered per day (cleared at midnight
// and when it grows past 20,000 answers). Same answers as before, just not recomputed.
var _dayMemo = { key: '', at: 0, m: {} };
function dayMemo(kind, s, fn){
  var now = Date.now();
  if (now - _dayMemo.at > 1000) {
    _dayMemo.at = now; var t = new Date(), k = t.getFullYear() + '-' + t.getMonth() + '-' + t.getDate();
    if (k !== _dayMemo.key) { _dayMemo.key = k; _dayMemo.m = {}; _dayMemo.n = 0; }
  }
  var key = kind + '|' + s, v = _dayMemo.m[key];
  if (v !== undefined) return v;
  if ((_dayMemo.n = (_dayMemo.n || 0) + 1) > 20000) { _dayMemo.m = {}; _dayMemo.n = 1; }
  return (_dayMemo.m[key] = fn(s));
}
function isToday(s)  { return dayMemo('t', s, function(x){ return !!sd(pd(x), getToday()); }); }
function isTmrw(s)   { return dayMemo('m', s, function(x){ return !!sd(pd(x), getTomorrow()); }); }
function isLate(s)   { return dayMemo('l', s, function(x){ var t=getToday(); var d=pd(x); return !!(d&&d<t&&!sd(d,t)); }); }
var isLate2 = isLate;
function nextSunday() {
  var d=getToday(); var day=d.getDay(); var diff=day===0?7:7-day;
  d.setDate(d.getDate()+diff); return d;
}
function isSunday(s) { return dayMemo('s', s, function(x){ return !!sd(pd(x), nextSunday()); }); }
function isArrToday(ts) { return dayMemo('a', ts, isArrTodayRaw); }
function isArrTodayRaw(ts) {
  if (!ts) return false;
  var t=getToday();
  var s = String(ts).trim(), p = s.split('/');
  if (p.length >= 3) { var d=new Date(parseInt(p[2],10),parseInt(p[0],10)-1,parseInt(p[1],10)); if(!isNaN(d.getTime())) return sd(d,t); }
  var d2=new Date(s); return !isNaN(d2.getTime())&&sd(d2,t);
}

// ── FORMATTERS ─────────────────────────────────────────────────
function fmtD(s) { return dayMemo('f', s, fmtDRaw); }
function fmtDRaw(s) {
  if (!s) return '-';
  var d=pd(s); if(!d) return s;
  return d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'});
}
function fmtP(p) {
  if (!p) return '-';
  if (/^\s*\+/.test(String(p)) && !/^\s*\+1/.test(String(p))) return String(p).trim();   // international: keep as typed
  var d=String(p).replace(/\D/g,'');
  if(d.length===10) return '('+d.slice(0,3)+') '+d.slice(3,6)+'-'+d.slice(6);
  if(d.length===11&&d[0]==='1') return '('+d.slice(1,4)+') '+d.slice(4,7)+'-'+d.slice(7);
  return p;
}
function fmtA(ts) {
  if (!ts) return '-';
  var s=String(ts).trim(), p=s.split('/');
  if(p.length>=3){ var d=new Date(parseInt(p[2],10),parseInt(p[0],10)-1,parseInt(p[1],10)); if(!isNaN(d.getTime())) return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); }
  var d2=new Date(s); if(!isNaN(d2.getTime())) return d2.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  return ts;
}
function d2us(v) {
  if(!v) return '';
  var d=pd(v); if(!d) return '';
  return (d.getMonth()+1)+'/'+d.getDate()+'/'+d.getFullYear();
}
function tsToDateInput(ts) {
  if (!ts) return '';
  var s=String(ts).trim(), p=s.split('/'), d;
  if (p.length>=3) d=new Date(parseInt(p[2],10),parseInt(p[0],10)-1,parseInt(p[1],10));
  if (!d||isNaN(d.getTime())) d=new Date(ts);
  if (!d||isNaN(d.getTime())) return '';
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

// ── PHONE NORMALIZATION (E.164) ──────────────────────────────────
// Added for the Twilio migration groundwork (Fase 1 — see
// docs/TWILIO_MIGRATION_AUDIT.md). Pure/local-only: does not call any
// network API and is not used by the native sms: flow (which keeps using
// its own raw digit-stripping, unchanged, to avoid any behavior change).
// Never guesses a country code for an ambiguous international number —
// returns invalid instead of inventing one.
function normalizePhoneE164(raw) {
  var original = raw == null ? '' : String(raw);
  var trimmed = original.trim();
  if (!trimmed) return { original: original, e164: '', valid: false, reason: 'Phone number is empty' };
  var hasPlus = trimmed.charAt(0) === '+';
  var digits = trimmed.replace(/[^\d]/g, '');
  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15) {
      return { original: original, e164: '', valid: false, reason: 'International number must have 8–15 digits after +' };
    }
    return { original: original, e164: '+' + digits, valid: true, reason: '' };
  }
  if (digits.length === 10) {
    return { original: original, e164: '+1' + digits, valid: true, reason: '' };
  }
  if (digits.length === 11 && digits.charAt(0) === '1') {
    return { original: original, e164: '+' + digits, valid: true, reason: '' };
  }
  return { original: original, e164: '', valid: false, reason: 'Not a recognizable 10-digit US number, and no leading + for an international number' };
}

// ── STRING HELPERS ─────────────────────────────────────────────
function fuzzyMatch(a, b) {
  a = a.toUpperCase().trim(); b = b.toUpperCase().trim();
  if(a===b) return true;
  var ap=a.split(' '), bp=b.split(' ');
  var matches=0;
  ap.forEach(function(p){if(p.length>1&&bp.some(function(q){return q.indexOf(p)>=0||p.indexOf(q)>=0;}))matches++;});
  return matches>=Math.min(ap.length,bp.length)&&matches>0;
}

// ── RETURN / PICKUP MODEL (single client-side source of truth) ─────────
// Mirrors the SQL functions in migrations/20261010_add_passenger_return_operator.sql
// (airvalet_departure_operator / airvalet_pickup_location). Every screen,
// print, TV view and SMS builder asks THESE helpers where the vehicle is
// picked up — nothing reads delivery_at_customs on its own to decide it.
//   Flying with  = departure, from the ticket prefix ('A-' = Ascend). History.
//   Returning with (return_operator) = MAKERS | ASCEND | OTHER, editable.
//   Pickup: MAKERS → Hangar 19 (Customs only as a staff-approved EXCEPTION,
//           i.e. delivery_at_customs) · ASCEND → Customs · OTHER → manual.
var RETURN_OPERATOR_LABELS = { MAKERS: 'Makers Air', ASCEND: 'Ascend', OTHER: 'Other' };
function departureOperator(r) {
  return /^A-/.test(String((r && r.ticket) || '')) ? 'ASCEND' : 'MAKERS';
}
// Rows saved before return_operator existed (delivered history) have none;
// derive it the same way the migration backfill did.
function returnOperator(r) {
  if (!r) return null;
  if (r.return_operator === 'MAKERS' || r.return_operator === 'ASCEND' || r.return_operator === 'OTHER') return r.return_operator;
  if (r.not_returning_with_makers_air) return 'OTHER';
  return departureOperator(r);
}
// 'HANGAR_19' | 'CUSTOMS' | null (null = OTHER: manual handling, no place)
function pickupLocation(r) {
  var op = returnOperator(r);
  if (op === 'MAKERS') return r.delivery_at_customs ? 'CUSTOMS' : 'HANGAR_19';
  if (op === 'ASCEND') return 'CUSTOMS';
  return null;
}
function isCustomsException(r) {
  return returnOperator(r) === 'MAKERS' && !!r.delivery_at_customs;
}
function isCustomsRequestPending(r) {
  return returnOperator(r) === 'MAKERS' && !r.delivery_at_customs && !!r.customs_exception_requested_at;
}
function pickupLabel(r) {
  var p = pickupLocation(r);
  return p === 'HANGAR_19' ? 'Hangar 19' : p === 'CUSTOMS' ? 'Customs' : 'Manual (Other)';
}

// ── REQUIRED MOVE (single decision for Dashboard + TV) ────────────────
// Where the vehicle is NOW comes from the existing `loc` field (no new
// state); 'CUSTOMS' is a valid loc value for a vehicle staged at Customs.
// Where it must BE comes from pickupLocation() above. The only output:
//   'MOVE_TO_HANGAR_19' | 'MOVE_TO_CUSTOMS' | null
// Other return → never an automatic move. A pending Customs request keeps
// the Hangar 19 target (pickupLocation already says so) until approved.
var CUSTOMS_LOC = 'CUSTOMS';
function vehicleLocationKey(r) {
  var l = String((r && r.loc) || '').trim().toUpperCase().replace(/\s+/g, ' ');
  return l === 'HANGAR 19' ? 'HANGAR_19' : l === CUSTOMS_LOC ? 'CUSTOMS' : 'ELSEWHERE';
}
function requiredMove(r) {
  if (!r || r.status === 'DELIVERED' || r.status === 'ARCHIVED' || r.isOfflinePending) return null;
  var target = pickupLocation(r);
  if (!target) return null;
  return vehicleLocationKey(r) === target ? null : 'MOVE_TO_' + target;
}
function requiredMoveLabel(move) {
  return move === 'MOVE_TO_CUSTOMS' ? 'MOVE TO CUSTOMS' : move === 'MOVE_TO_HANGAR_19' ? 'MOVE TO H19' : '';
}

// ── KEY COPY + FLIGHT TAG (portrait, Epson page mode) ─────────────────
// Both tags print turned 90° so they read upright while the key hangs from
// the sleeve ring. Measured with owner test prints on the TM-m30II
// (2026-10-28): the sleeve takes 58 mm of paper and ~10 mm of it is the
// cutter margin, so the page area is 384 dots long (reading width) by the
// 576-dot printable width (reading height). Font A 12×24, font B 10×24.
// Every <text> carries all of its attributes: ePOS keeps the previous size
// and alignment otherwise (the old Key Copy printed its bottom half at
// double size). A field prints only when it exists — never N/A or blanks.
var TAG_READ_W = 384, TAG_READ_H = 576, TAG_TOP = 8, TAG_LS = 30;
var TAG_CELL = { A: [12, 24], B: [10, 24] };
function tagSeg(t, font, o) { o = o || {}; return { t: String(t), font: font, w: o.w || 1, h: o.h || 1, em: !!o.em, rev: !!o.rev }; }
function tagSegW(s) { return s.img ? s.img.w : s.t.length * TAG_CELL[s.font][0] * s.w; }
function tagSegH(s) { return s.img ? s.img.h : TAG_CELL[s.font][1] * s.h; }

// Brand on every tag (owner 2026-12-08: "AirValet by Farber Parking", new logo, same tag size).
// 1-bit raster, 360x36 dots, row-major, MSB first, 1 = black: the ticket lockup
// (assets/airvalet-ticket-lockup.png, small solid symbol + AirValet) at 31 dots
// high with "by Farber Parking" (Inter 600) on the wordmark baseline. Same
// lockup as the customer ticket and the pilot slips. Text fallback: the old
// printed line, used when the raster is off (localStorage tags_logo_off = '1')
// or not valid. In page mode an image sits with its bottom-left corner on the
// print position, the same rule as the text baseline used below.
var TAG_BRAND = { w: 360, h: 36, b64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOAAAAAAAAAAAAAAAAAAAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfwAAAAAIAAAABwAB4AAAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf4AAAAAYAAAAB4AB4AAAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAA/8AAAAAcAA4AB4ADwAAAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHwA88AAAAA8AA4AA8ADwAAAPAAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH8A48AAAAA8AA4AA8AHwAAAPAAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/h88AAAAB+AA4AAeAHgAAAPAAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/4/4AAAAB+AAAAAeAPgAAAPAAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH///4AAAAD/AAAAAfAPAAAAPAAAADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB///4AAAAD/AAAAMPAPAA4APAB4ADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP//wAAAAH3gA498PAeAH/PPAP/Af/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//wAAAAHngA4/8HgeAf//PAf/wf/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf/8AAAAPjwA4/4Hg8A///PA//4f/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH//AAAAPDwA4/gHw8B8D/PB8D4DwAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAB//wAAAPD4A4/ADw8D4A/PD4A8DwAAHAAAAf8AAA4AAAAA/wAAA4BwAAAAAAD//+AAAeB4A4+AD54DwAfPHwAeDwAAHAAAAf8AAA4AAAAA/4AAA4BwAAAAAAD5//gAAeB8A48AB54HgAfPHgAeDwAAHAAAAcAAAA4AAAAA48AAA4AAAAAAAAH4f/wAA//8A48AB7wHgAPPH//+DwAAHMMDAYAOBk5gDAyAwcPBm4YhGAZgAAHwD/wAA//+A48AA/wHgAPPH//+DwAAH/OHAYA/j+/4Px/Awc/h+45z/h/gAAHwA/gAB//+A48AA/wHgAPPH//+DwAAH/OHAYB7z8/4f5+Awc7x+5xz/j/gAAPgAPgAB4AfA48AA/gHgAfPHwAADwAAHDnGAf4Rzw4c454Aw8Rxw7hzjjjgADPgABAAD4APA48AAfgDwAfPHwAADwAAHDnOAf4Dzg4c4ZwA/4Bxg/BzhjBgAH/gAAAADwAPg48AAfAD4A/PD4AwDwAAHDjOAcA/zg4c/9wA/w/xg/BzhnBgAH/AAAAAHgAHg48AAPAB8B/PB8B4DwAAHDjsAYB9zg4c4BwA4B9xg/hzhjBgAH/gAAAAHgAHw48AAPAB/H/PB/H4DwAAHDj8AYBxzg4c4BwAwBxxg7xzhjjgAA/4AAAAPAADw48AAGAAf//PA//wDwAAHnh4AYBxzg8845wAwBxxg5xzhj3gAAP4AAAAPAADw48AAGAAP/vPAP/gDwAAH/B4AYB/zg/4f5wAwB/xg45zhh/gAAD4AAAAOAAB44cAAEAAD8OPAD+ADgAAHeB4AYA/zg7wPxwAwA+xg4dzhg5gAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAADjgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHgAAAAAAAAAAAAAAAAAAAAAD/gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAAAAAAAAAAAAAAAAAAAAAA+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
var TAG_BRAND_TEXT = 'AIRVALET BY FARBER PARKING';
function tagBrandOk() { return !!(TAG_BRAND && TAG_BRAND.b64 && TAG_BRAND.w % 8 === 0 && TAG_BRAND.b64.length === Math.ceil(TAG_BRAND.w / 8 * TAG_BRAND.h / 3) * 4); }
function tagBrandOn(o) {
  if (o && o.logo === false) return false;
  try { if (typeof localStorage !== 'undefined' && localStorage.getItem('tags_logo_off') === '1') return false; } catch (e) {}
  return tagBrandOk();
}
function tagBrandImageXml() { return '<image width="' + TAG_BRAND.w + '" height="' + TAG_BRAND.h + '" color="color_1" mode="mono">' + TAG_BRAND.b64 + '</image>'; }
// Standard mode (dashboard tag, old tags, rental log): the brand centered, one
// raster 36 dots high, or the printed text line when the raster is off.
function tagBrandStdXml(o) {
  return tagBrandOn(o) ? '<text align="center"/>' + tagBrandImageXml()
    : '<text align="center" font="font_b" width="1" height="1" em="true" reverse="false">' + TAG_BRAND_TEXT + '&#10;</text>';
}
// Page mode (key copy, flight tag): one row; the segment text is what the logo says.
function tagBrandRow(o) {
  if (!tagBrandOn(o)) return { L: [tagSeg(TAG_BRAND_TEXT, 'B', { em: 1 })] };
  var s = tagSeg(TAG_BRAND_TEXT, 'B'); s.img = { w: TAG_BRAND.w, h: TAG_BRAND.h };
  return { L: [s] };
}
function tagRowSegs(l) { return (l.L || []).concat(l.R || []); }
function tagRowMaxH(l) { return Math.max.apply(null, tagRowSegs(l).map(tagSegH)); }
function tagRowsHeight(rows) {
  return rows.reduce(function(y, l){ return y + (l.feed || Math.max(l.ls || TAG_LS, tagRowMaxH(l))); }, TAG_TOP);
}
// Word wrap; a word longer than a line is split (never silently dropped).
function tagWrap(text, cols) {
  var out = [], cur = '';
  String(text || '').split(/\s+/).filter(Boolean).forEach(function(w){
    while (w.length > cols) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, cols)); w = w.slice(cols); }
    if (!cur) cur = w; else if ((cur + ' ' + w).length <= cols) cur += ' ' + w; else { out.push(cur); cur = w; }
  });
  if (cur) out.push(cur);
  return out;
}
function tagPadCenter(t, n) { t = String(t); var l = Math.max(0, Math.floor((n - t.length) / 2)); var s = new Array(l + 1).join(' ') + t; while (s.length < n) s += ' '; return s; }
function tagPlace(l) {
  var xs = [], x = 0, rx = TAG_READ_W;
  (l.R || []).forEach(function(s){ rx -= tagSegW(s); });
  (l.L || []).forEach(function(s){ xs.push([s, x]); x += tagSegW(s); });
  (l.R || []).forEach(function(s){ xs.push([s, rx]); rx += tagSegW(s); });
  return xs;
}
// 'HH:MM' (24 h, as saved) → '5:30 PM'; anything else → ''.
function tagTime(hhmm) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m || +m[1] > 23) return '';
  var h = +m[1];
  return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM');
}
// r.ret → { label: 'MON NOV 2', year: 2026 } or null.
function tagDate(ret) {
  var d = pd(ret);
  if (!d) return null;
  return { year: d.getFullYear(),
    label: (d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + d.toLocaleDateString('en-US', { month: 'short' }) + ' ' + d.getDate()).toUpperCase() };
}
var TAG_WASH_TEXT = { CARWASH: 'CAR WASH · CONFIRMED', SEND_PRICE: 'CAR WASH? PRICE PENDING', REQUESTED: 'CAR WASH REQUESTED', WASHED: 'CAR WASH · DONE' };

// o = { ascend, pickupAuth, approx, wash: 'CARWASH'|'SEND_PRICE'|'WASHED'|'REQUESTED'|'', now: Date }
function keyCopyRows(r, o, fit) {
  var cols = Math.floor(TAG_READ_W / 12), half = Math.floor(cols / 2), bcols = Math.floor(TAG_READ_W / 10), out = [];
  var A = function(t, x){ return tagSeg(t, 'A', x); }, B = function(t, x){ return tagSeg(t, 'B', x); };
  var lines = function(t, x){ return tagWrap(t, cols).map(function(l){ return { L: [A(l, x)] }; }); };
  // Small print (car, phone, pickup, notes): font B, rows 26 dots apart.
  var small = function(t, x){ return tagWrap(t, bcols).map(function(l){ return { L: [B(l, x)], ls: 26 }; }); };
  // Owner 2026-12-08: NAME, HANGAR and RETURN TIME are read from across the
  // lot: fit.big (3, then 2) dots-high multiplier, double width. The return
  // date keeps its black bar. fit.dense (last resort): single height, tight
  // gaps. Nothing is ever dropped and a name is never cut.
  var gap = function(n){ return { feed: fit.dense ? Math.round(n / 3) : n }; }, bigH = fit.dense ? 1 : 2, nameH = fit.dense ? 1 : fit.big;
  out.push(tagBrandRow(o), gap(6));
  // Name: double width on up to 2 lines when every word fits a line; else
  // normal width, wrapped on words (tagWrap splits only a word longer than a line).
  var n = ((o.ascend ? '[A] ' : '') + String(r.name || '')).trim().toUpperCase();
  var nw = tagWrap(n, half);
  if (nw.length && nw.length <= 2 && n.split(/\s+/).every(function(w){ return w.length <= half; })) nw.forEach(function(l){ out.push({ L: [A(l, { w: 2, h: nameH, em: 1 })] }); });
  else out = out.concat(lines(n, { h: Math.min(nameH, 2), em: 1 }));
  // Owner 2026-12-09 ("sim, linha nova"): the time the guest LEAVES (Makers flight picked at check-in), big, its own
  // line under the name. The return bar below stays exactly as it was (D86); the return time rule (D89) is untouched.
  if (r.out_ms != null && typeof mkTime12 === 'function') {
    var ow = typeof mkDayWord === 'function' ? mkDayWord({ depMs: r.out_ms }, o.now.getTime()) : 'Today';
    out.push(gap(4), { L: [B('LEAVES ' + (ow === 'Today' ? '' : ow.toUpperCase() + ' ')), A(mkTime12(r.out_ms), { w: 2, h: bigH, em: 1 })] });
  }
  out.push(gap(8));
  var d = tagDate(r.ret), tm = tagTime(r.departure_time);
  var rl = d ? d.label + (d.year !== o.now.getFullYear() ? ' ' + d.year : '') : 'NO DATE';
  // Dense: the label goes inside the bar ('RET FRI OCT 30') instead of its own row.
  // Ascend: white on black, on the right of the RETURN label row (or its own row).
  var asc = o.ascend ? [B('ASCEND · PRIVATE FLIGHT', { em: 1, rev: 1 })] : null;
  if (fit.dense && rl.length + 4 <= half) rl = 'RET ' + rl; else { out.push({ L: [B('RETURN')], R: asc || [] }); asc = null; }
  if (asc) out.push({ L: asc });
  if (rl.length <= half) out.push({ L: [A(tagPadCenter(rl, half), { w: 2, h: fit.retH, em: 1, rev: 1 })] });
  else out.push({ L: [A(tagPadCenter(rl, cols), { h: fit.retH, em: 1, rev: 1 })] });
  // Return time (pickup time) right under the date, double size.
  var extra = [tm, d && !tm && o.approx ? 'APPROX' : '', d ? '' : 'CONFIRM RETURN'].filter(Boolean).join(' · ');
  if (extra) out.push({ L: [A(extra, { w: extra.length <= half ? 2 : 1, h: bigH, em: 1 })] });
  out.push(gap(8));
  var loc = String(r.loc || '').trim().toUpperCase() || 'NO HANGAR';
  if (loc.length <= half) out.push({ L: [A(loc, { w: 2, h: nameH, em: 1 })] });
  else out = out.concat(lines(loc, { h: bigH, em: 1 }));
  if (pickupLocation(r) === 'CUSTOMS') {
    out.push(gap(4), { L: [A(tagPadCenter('DELIVER TO CUSTOMS', cols), { h: bigH, em: 1, rev: 1 })] });
    if (isCustomsException(r)) out = out.concat(lines('MAKERS EXCEPTION - APPROVED', { em: 1 }));
  }
  if (isCustomsRequestPending(r)) out = out.concat(lines('CUSTOMS REQUESTED - PENDING · HANGAR 19 UNTIL APPROVED', { em: 1 }));
  if (r.ticket) out.push(gap(4), { L: [B('TICKET '), A(r.ticket, { w: 2, h: bigH, em: 1 })] });
  if (o.wash === 'CARWASH') out.push(gap(6), { L: [A(tagPadCenter(TAG_WASH_TEXT.CARWASH, cols), { h: bigH, em: 1, rev: 1 })] });
  else if (TAG_WASH_TEXT[o.wash]) out.push(gap(6), { L: [A(TAG_WASH_TEXT[o.wash], { em: o.wash !== 'REQUESTED' })] });
  out.push(gap(10));
  var veh = [r.car, r.color].map(function(v){ return String(v || '').trim(); }).filter(Boolean).join(' · ').toUpperCase();
  if (veh) out = out.concat(small(veh, { em: 1 }));
  if (String(r.phone || '').trim()) out.push({ L: [B(fmtP(r.phone))], ls: 26 });
  if (o.pickupAuth) out = out.concat(small('AUTH PICKUP: ' + String(r.pickup_auth_name).trim().toUpperCase() + (r.pickup_auth_phone ? ' ' + fmtP(r.pickup_auth_phone) : '') + ' · CHECK ID', { em: 1 }));
  if (returnOperator(r) === 'OTHER') out = out.concat(small('RETURNING WITH OTHER · CONFIRM BEFORE STAGING', { em: 1 }));
  out = out.concat(tagObsRows(r, bcols, fit.obs, B, B, 26));
  return out;
}

// Afternoon flight update: same model, tail number and return time are the
// big items; hangar, ticket and car wash become plain lines.
function flightTagRows(r, o, fit) {
  var cols = Math.floor(TAG_READ_W / 12), half = Math.floor(cols / 2), out = [];
  var A = function(t, x){ return tagSeg(t, 'A', x); }, B = function(t, x){ return tagSeg(t, 'B', x); };
  var lines = function(t, x){ return tagWrap(t, cols).map(function(l){ return { L: [A(l, x)] }; }); };
  // fit.dense (last resort): single-height name, tighter gaps. The black bar
  // (tail + return time, owner 10/28) stays big; nothing is dropped.
  var gap = function(n){ return { feed: fit.dense ? Math.round(n / 3) : n }; };
  out.push(tagBrandRow(o), gap(fit.dense ? 2 : 6), o.ascend ? { L: [B('ASCEND · FLIGHT', { em: 1, rev: 1 }), B(' · TAIL · RETURN TIME')] } : { L: [B('FLIGHT TAG · TAIL · RETURN TIME')] });
  var tail = String(r.return_flight || '').trim().toUpperCase(), tm = tagTime(r.departure_time), d = tagDate(r.ret);
  var bar = (tail || 'NO FLIGHT') + '  ' + (tm || 'TIME TBD');
  if (bar.length <= half) out.push({ L: [A(tagPadCenter(bar, half), { w: 2, h: fit.big, em: 1, rev: 1 })] });
  else out = out.concat(tagWrap(bar, cols).map(function(l){ return { L: [A(tagPadCenter(l, cols), { h: fit.big, em: 1, rev: 1 })] }; }));
  var dl = d ? d.label + (d.year !== o.now.getFullYear() ? ' ' + d.year : '') : 'NO DATE';
  out.push(gap(8), { L: [A('RETURN ', { h: 2 }), A(dl, { w: 7 * 12 + dl.length * 24 <= TAG_READ_W ? 2 : 1, h: 2, em: 1 })] });
  out.push(gap(12));
  out = out.concat(lines(((o.ascend ? '[A] ' : '') + String(r.name || '')).trim().toUpperCase(), { h: fit.dense ? 1 : 2, em: 1 }));
  var where = [String(r.loc || '').trim().toUpperCase(), r.ticket ? 'TICKET ' + r.ticket : ''].filter(Boolean).join(' · ');
  if (where) out.push({ L: [A(where, { h: fit.dense ? 1 : 2 })] });
  if (pickupLocation(r) === 'CUSTOMS') out.push({ L: [A('DELIVER TO CUSTOMS', { em: 1 })] });
  if (isCustomsRequestPending(r)) out = out.concat(lines('CUSTOMS REQUESTED - PENDING', { em: 1 }));
  if (TAG_WASH_TEXT[o.wash]) out.push({ L: [A('[ ' + TAG_WASH_TEXT[o.wash] + ' ]', { em: 1 })] });
  out.push(gap(8));
  var veh = [r.car, r.color].map(function(v){ return String(v || '').trim(); }).filter(Boolean).join(' · ').toUpperCase();
  if (veh) out = out.concat(lines(veh));
  if (String(r.phone || '').trim()) out.push({ L: [B(fmtP(r.phone))] });
  if (o.pickupAuth) out = out.concat(lines('AUTH PICKUP: ' + String(r.pickup_auth_name).trim().toUpperCase() + ' · CHECK ID', { em: 1 }));
  if (returnOperator(r) === 'OTHER') out = out.concat(lines('RETURNING WITH OTHER · CONFIRM', { em: 1 }));
  out = out.concat(tagObsRows(r, cols, fit.obs, A, B));
  return out;
}
// Notes only when there are any; past the limit say so on paper.
function tagObsRows(r, cols, max, A, B, rowLs) {
  var obs = String(r.obs || '').trim().toUpperCase();
  if (!obs) return [];
  var ls = tagWrap('OBS: ' + obs, cols), out = ls.slice(0, max).map(function(l, i){ return { L: i === 0 ? [A('OBS:', { em: 1 }), A(l.slice(4))] : [A(l)], ls: rowLs }; });
  if (ls.length > max) out.push({ L: [B('>> MORE NOTES IN AIRVALET', { em: 1 })], ls: rowLs });
  return out;
}
// Biggest layout that fits the reading height; the last step is used anyway
// (fits:false) — nothing is ever dropped.
var KEY_COPY_FITS = [{ retH: 3, big: 3, obs: 2 }, { retH: 3, big: 2, obs: 2 }, { retH: 2, big: 2, obs: 2 }, { retH: 2, big: 2, obs: 1 }, { retH: 2, big: 2, obs: 1, dense: 1 }];
var FLIGHT_TAG_FITS = [{ big: 3, obs: 2 }, { big: 3, obs: 1 }, { big: 2, obs: 1 }, { big: 2, obs: 1, dense: 1 }];
function tagLayout(kind, r, o) {
  var steps = kind === 'flight' ? FLIGHT_TAG_FITS : KEY_COPY_FITS, rows = null;
  for (var i = 0; i < steps.length; i++) {
    rows = kind === 'flight' ? flightTagRows(r, o, steps[i]) : keyCopyRows(r, o, steps[i]);
    if (tagRowsHeight(rows) <= TAG_READ_H) return { rows: rows, fits: true };
  }
  return { rows: rows, fits: false };
}
// rows → ePOS-Print SOAP envelope (page mode, text running top_to_bottom).
function tagPageXml(rows) {
  var x = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>'
    + '<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print"><page>'
    + '<area x="0" y="0" width="' + TAG_READ_H + '" height="' + TAG_READ_W + '"/><direction dir="top_to_bottom"/>';
  var y = TAG_TOP;
  rows.forEach(function(l){
    if (l.feed) { y += l.feed; return; }
    var maxH = tagRowMaxH(l);
    tagPlace(l).forEach(function(p){
      var s = p[0];
      x += '<position x="' + p[1] + '" y="' + (y + maxH) + '"/>'
        + (s.img ? tagBrandImageXml()
          : '<text font="font_' + s.font.toLowerCase() + '" width="' + s.w + '" height="' + s.h + '" em="' + s.em + '" reverse="' + s.rev + '">' + escapeHTML(s.t) + '</text>');
    });
    y += Math.max(l.ls || TAG_LS, maxH);
  });
  return x + '</page><cut type="feed"/></epos-print></s:Body></s:Envelope>';
}

// ═══════════════════════════════════════════════════════════════
// v2-C (owner 2026-12-08): Makers name search at check-in — "pelo first name ou pelo last name, sempre achando o
// passageiro, real e atualizado". Port of normTokens + NICKNAMES (supabase/functions/_shared/manifest/match.ts):
// accents, apostrophes and hyphens do not matter, words in any order, a nickname finds the full name, one typo is
// forgiven from 4 letters on. Pure functions (tests/checkin-v2.test.mjs); the UI is ci2Suggest in index.html.
// Names stay internal to the team (never in a text to the guest, BRIEF rule 10).
// ═══════════════════════════════════════════════════════════════
var MK_SUFFIX = { JR: 1, SR: 1, II: 1, III: 1, IV: 1, V: 1 };
var MK_NICK = {
  MICHAEL: ['MIKE', 'MIKEY', 'MICK'], WILLIAM: ['BILL', 'WILL', 'BILLY', 'WILLIE', 'LIAM'], ROBERT: ['BOB', 'ROB', 'BOBBY', 'ROBBIE', 'BERT'],
  THOMAS: ['TOM', 'TOMMY'], JAMES: ['JIM', 'JIMMY', 'JAMIE'], DANIEL: ['DAN', 'DANNY'], DAVID: ['DAVE', 'DAVEY'],
  CHRISTOPHER: ['CHRIS'], CHRISTINE: ['CHRIS', 'CHRISSY'], MATTHEW: ['MATT'], JOSEPH: ['JOE', 'JOEY'], ANTHONY: ['TONY'],
  RICHARD: ['RICK', 'RICH', 'RICKY', 'DICK'], STEPHEN: ['STEVE'], STEVEN: ['STEVE'], KENNETH: ['KEN', 'KENNY'],
  RONALD: ['RON', 'RONNIE'], TIMOTHY: ['TIM', 'TIMMY'], JEFFREY: ['JEFF'], GREGORY: ['GREG'], NICHOLAS: ['NICK', 'NICKY'],
  SAMUEL: ['SAM', 'SAMMY'], SAMANTHA: ['SAM', 'SAMMY'], ELIZABETH: ['LIZ', 'BETH', 'BETSY', 'LIZZIE', 'ELIZA'],
  KATHERINE: ['KATE', 'KATIE', 'KATHY', 'KAT'], CATHERINE: ['CATHY', 'KATE', 'CAT'], SUSAN: ['SUE', 'SUSIE'],
  MARGARET: ['MAGGIE', 'PEGGY', 'MEG'], ANDREW: ['ANDY', 'DREW'], ALEXANDER: ['ALEX'], ALEXANDRA: ['ALEX', 'SANDRA'],
  EDWARD: ['ED', 'EDDIE', 'TED'], CHARLES: ['CHARLIE', 'CHUCK'], PATRICK: ['PAT'], PATRICIA: ['PAT', 'PATTY', 'TRISH'],
  BENJAMIN: ['BEN', 'BENNY'], JONATHAN: ['JON'], NATHANIEL: ['NATE', 'NATHAN'], DOUGLAS: ['DOUG'], RAYMOND: ['RAY'],
  GERALD: ['GERRY', 'JERRY'], LAWRENCE: ['LARRY'], PHILIP: ['PHIL'], PHILLIP: ['PHIL'], FREDERICK: ['FRED'],
  JENNIFER: ['JEN', 'JENNY'], REBECCA: ['BECKY'], DEBORAH: ['DEB', 'DEBBIE'], VICTORIA: ['VICKY', 'TORI'],
  ZACHARY: ['ZACH'], JOSHUA: ['JOSH'], NICOLE: ['NIKKI'], DONALD: ['DON'], GARY: ['GARRY']
};
function mkNick(a, b){ return (MK_NICK[a] || []).indexOf(b) >= 0 || (MK_NICK[b] || []).indexOf(a) >= 0; }
// "José D'Amostra-Souza Jr" → ['JOSE', 'DAMOSTRA', 'SOUZA'] (the robot's "JOS" from older readings still finds JOSE: 1 typo).
function mkNormTokens(s){
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/['’`]/g, '').replace(/[^A-Z]+/g, ' ').trim().split(/\s+/).filter(function(t){ return t && !MK_SUFFIX[t]; });
}
// Family key (critique C #1): the same words but the suffix KEPT — JOHN FAKERSON JR is not his father.
// Search still ignores the suffix (typing "John Fakerson" finds both); joining and history never do.
function mkFamKey(s){
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/['’`]/g, '').replace(/[^A-Z]+/g, ' ').trim();
}
// Damerau-Levenshtein distance <= 1 (one letter wrong, missing, extra, or two swapped).
function mkDL1(a, b){
  if (a === b) return true;
  var la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false;
  var i = 0; while (i < la && i < lb && a.charAt(i) === b.charAt(i)) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a.charAt(i) === b.charAt(i + 1) && a.charAt(i + 1) === b.charAt(i) && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
// One typed word against the candidate's words (and pairs of them joined: FICTICIO+SOUZA, typed "FICTICIOSOUZA").
// exact 4 · start of a word 3 · nickname 3 · one typo 1.5 (4+ letters) · inside a word 1 (3+ letters) · no match 0.
function mkTokScore(q, toks){
  var c = toks.slice(), best = 0;
  for (var i = 0; i + 1 < toks.length; i++) c.push(toks[i] + toks[i + 1]);
  for (var k = 0; k < c.length; k++) {
    var t = c[k], s = 0;
    if (t === q) s = 4;
    else if (t.indexOf(q) === 0 || mkNick(q, t)) s = 3;
    else if (q.length >= 4 && (mkDL1(q, t) || mkDL1(q, t.slice(0, q.length)) || mkDL1(q, t.slice(0, q.length + 1)) || mkDL1(q, t.slice(0, q.length - 1)))) s = 1.5;
    else if (q.length >= 3 && t.indexOf(q) > 0) s = 1;
    if (s > best) best = s;
  }
  return best;
}
// Every typed word must match; +1 when the first typed word is the first name and the last is the last name,
// +0.5 when the word count is the same (JOHN FAKERSON ranks over JOHN PAUL FAKERSON for "JOHN FAKERSON").
function mkNameScore(qt, ct){
  if (!qt.length || !ct.length) return 0;
  var sum = 0;
  for (var i = 0; i < qt.length; i++) { var s = mkTokScore(qt[i], ct); if (!s) return 0; sum += s; }
  if (qt.length >= 2 && mkTokScore(qt[0], [ct[0]]) >= 3 && mkTokScore(qt[qt.length - 1], [ct[ct.length - 1]]) >= 3) sum += 1;
  if (qt.length >= 2 && qt.length === ct.length) sum += 0.5;
  return sum;
}
// Server rows → one shape. v2 RPC (migration 20261172): {name, flight, tail, dest, dep_at, d, time, gone}.
// v1 RPC (today): {d, name, flight, time, dest} — the departure is that day (0 = today, 1 = tomorrow) at "HH:MM".
// depMs null = time unsure (same flight number on two planes, owner 11/21): shown with "time unsure", never guessed.
function mkRowsFrom(raw, nowMs){
  var base = new Date(nowMs); base.setHours(0, 0, 0, 0);
  return (Array.isArray(raw) ? raw : []).map(function(n){
    var name = String(n && n.name || '').trim().toUpperCase(); if (!name) return null;
    var dep = n.dep_at ? Date.parse(n.dep_at) : NaN, tm = /^(\d{1,2}):(\d{2})/.exec(String(n.time || ''));
    if (isNaN(dep) && tm) { var d = new Date(base.getTime()); d.setDate(d.getDate() + (+n.d || 0)); d.setHours(+tm[1], +tm[2], 0, 0); dep = d.getTime(); }
    // hide_at (v2, time unsure only): the LAST leg that number could be — used to hide the line, never shown.
    var hide = n.hide_at ? Date.parse(n.hide_at) : NaN;
    return { name: name, toks: mkNormTokens(name), fk: mkFamKey(name), flight: String(n.flight || ''), tail: String(n.tail || '').toUpperCase().slice(-2), dest: String(n.dest || ''),
      depMs: isNaN(dep) ? null : dep, hideMs: isNaN(dep) && !isNaN(hide) ? hide : null, day: +n.d || 0, gone: !!n.gone };
  }).filter(Boolean);
}
// Owner 11/06 (D63): gone 30 min after the departure (or as soon as the server says the plane left, v2);
// shown from now to 36 h ahead (the 6:45 AM flight tomorrow already shows tonight).
function mkVisible(r, nowMs){
  if (!r || r.gone) return false;
  if (r.depMs == null) return r.hideMs == null || r.hideMs + 30 * 60000 >= nowMs;   // time unsure: shown until the last possible leg left
  return r.depMs + 30 * 60000 >= nowMs && r.depMs <= nowMs + 36 * 3600000;
}
function mkKey(r){ return (r.fk || r.toks.join(' ')) + '|' + r.flight + '|' + (r.depMs == null ? '?' : r.depMs); }
// Same name, different flight = separate lines (MB05: father and son, or two legs) — nothing is chosen alone.
function mkSearch(rows, q, nowMs){
  var qt = mkNormTokens(q); if (!qt.length) return [];
  var seen = {}, out = [];
  (rows || []).forEach(function(r){
    if (!mkVisible(r, nowMs)) return;
    var k = mkKey(r); if (seen[k]) return;
    var s = mkNameScore(qt, r.toks); if (!s) return;
    seen[k] = true; out.push({ row: r, score: s });
  });
  out.sort(function(a, b){
    return b.score - a.score || (a.row.depMs == null) - (b.row.depMs == null) || (a.row.depMs || 0) - (b.row.depMs || 0) || (a.row.name < b.row.name ? -1 : a.row.name > b.row.name ? 1 : 0);
  });
  return out;
}
function mkTime12(ms){ var d = new Date(ms), h = d.getHours(); return ((h + 11) % 12 + 1) + ':' + ('0' + d.getMinutes()).slice(-2) + ' ' + (h < 12 ? 'AM' : 'PM'); }
// "Today" / "Tomorrow" / "Fri" for the chip in front of the line.
function mkDayWord(r, nowMs){
  if (r.depMs == null) return r.day ? 'Tomorrow' : 'Today';
  var a = new Date(nowMs); a.setHours(0, 0, 0, 0); var b = new Date(r.depMs); b.setHours(0, 0, 0, 0);
  var n = Math.round((b - a) / 864e5);
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : b.toLocaleDateString('en-US', { weekday: 'short' });
}
// "6:45 AM · WM · Marsh Harbour" (tail = the 2 letters the team uses; flight number only when the tail is unknown).
function mkLine(r, destName){
  return [r.depMs == null ? 'Time unsure' : mkTime12(r.depMs), r.tail || (r.flight ? 'Flight ' + r.flight : ''), destName || r.dest].filter(Boolean).join(' · ');
}
// Our own past guests, one per normalized name (owner 11/20, D42): the newest REAL phone and the newest car/color.
// rows = tickets on this device; phoneReal(v) = the app's fake-phone rule (ci2PhoneReal).
// Keyed by the FAMILY key (suffix kept: JR ≠ father). alts = one entry per distinct real phone, newest first, each
// with the car last seen with that phone: two phones under one name (ANA MODELO 0311 / 0322) = two people or a
// changed number — never one "sure" suggestion (critique C #1). plate is kept but never filled (D55).
function ciRecurIndex(rows, phoneReal){
  var by = {};
  (rows || []).slice().sort(function(a, b){ return (b.id || 0) - (a.id || 0); }).forEach(function(r){
    if (!r || r.isOfflinePending) return;
    var toks = mkNormTokens(r.name); if (toks.length < 2) return;
    var k = mkFamKey(r.name), g = by[k];
    if (!g) g = by[k] = { key: k, toks: toks, name: String(r.name || '').trim().toUpperCase().replace(/\s+/g, ' '), phone: '', car: '', color: '', plate: '', visits: 0, lastId: r.id || 0, alts: [] };
    g.visits++;
    var real = phoneReal(r.phone), d10 = real ? String(r.phone).replace(/\D/g, '').slice(-10) : '';
    var alt = d10 ? g.alts.filter(function(a){ return a.d10 === d10; })[0] : null;
    if (d10 && !alt) { alt = { d10: d10, phone: r.phone, car: '', color: '', lastId: r.id || 0 }; g.alts.push(alt); }
    if (alt && !alt.car && String(r.car || '').trim()) { alt.car = r.car; alt.color = r.color || ''; }
    if (!g.phone && real) g.phone = r.phone;
    if (!g.car && String(r.car || '').trim()) { g.car = r.car; g.color = r.color || ''; g.plate = r.plate || ''; }
  });
  return by;
}
// The same past guest seen through one of their phones (for the "2 phones on file — ask" lines).
function ciRecurAlt(g, a){
  return { key: g.key + '|' + a.d10, toks: g.toks, name: g.name, phone: a.phone, car: a.car, color: a.color, plate: '', visits: g.visits, lastId: a.lastId, alts: [a], multi: true };
}
// Adendo C (owner 12/08): a past guest on a Makers flight = ONE suggestion (phone + last car + flight).
// Joined only when it is certain: the same normalized full name, ONE past guest with it, ONE person with it on the
// next flights, and (if a phone is typed already) the same phone. Otherwise both lines show, side by side (family,
// two people with the same name: never joined by guess — D35, D65).
// Joined only with ONE distinct real phone on file for that exact name (suffix kept). Two or more phones =
// the Makers line + one line per phone, each marked "2 phones on file — ask" (multi).
function mkJoin(found, idx, allRows, nowMs, typedDigits){
  var twins = {};
  (allRows || []).forEach(function(r){ if (mkVisible(r, nowMs)) { var k = r.fk || mkFamKey(r.name); twins[k] = (twins[k] || 0) + 1; } });
  var used = {}, items = found.map(function(f){
    var k = f.row.fk || mkFamKey(f.row.name), g = idx[k], digits = g ? String(g.phone || '').replace(/\D/g, '').slice(-10) : '';
    var multi = !!g && (g.alts || []).length >= 2;
    var phoneOk = !typedDigits || !digits || typedDigits.slice(-10) === digits;
    var join = !!g && twins[k] === 1 && !multi && phoneOk;
    if (join) used[k] = true;
    return { mk: f.row, score: f.score, rec: join ? g : null, twin: twins[k] > 1, multi: multi ? g : null, pastSameName: !!g && !join && !multi };
  });
  return { items: items, used: used };
}
// Pre-check-in (Adendo C): past guests on the flights of the next 36 h, already joined to phone and car.
// A name with 2+ phones on file shows too, marked (multi), and fills no phone; two people with the name on the
// next flights (twin) do not show (nothing to suggest).
function mkExpected(rows, idx, nowMs){
  var j = mkJoin((rows || []).filter(function(r){ return mkVisible(r, nowMs) && idx[r.fk || mkFamKey(r.name)]; }).map(function(r){ return { row: r, score: 0 }; }), idx, rows, nowMs, '');
  return j.items.filter(function(x){ return x.rec || (x.multi && !x.twin); }).sort(function(a, b){ return (a.mk.depMs == null) - (b.mk.depMs == null) || (a.mk.depMs || 0) - (b.mk.depMs || 0) || (a.mk.name < b.mk.name ? -1 : 1); });
}
// v2-F family phase 1 (owner 12/09, review/familia.md #3): "Traveling with" suggestions = the other people with the SAME
// last name on the SAME flight the picked Makers passenger is on (same number, same departure / day), still visible
// (D63: gone after take-off). Only names; the picked person and repeats are left out. A suggestion is never added alone.
function trvSuggestFrom(rows, row, nowMs){
  if (!row || !row.toks || !row.toks.length) return [];
  var sur = row.toks[row.toks.length - 1], seen = {}, out = [];
  seen[row.fk || mkFamKey(row.name)] = true;
  (rows || []).forEach(function(x){
    if (!x || !x.toks || !x.toks.length || !mkVisible(x, nowMs) || x.toks[x.toks.length - 1] !== sur) return;
    if (String(x.flight || '') !== String(row.flight || '')) return;
    if (x.depMs != null && row.depMs != null ? x.depMs !== row.depMs : (x.day || 0) !== (row.day || 0)) return;
    var k = x.fk || mkFamKey(x.name); if (seen[k]) return;
    seen[k] = true; out.push(x.name);
  });
  return out.slice(0, 8);
}
// A traveler's name as stored: capitals, single spaces, letters (accents kept), apostrophe, hyphen and dot only.
function trvNorm(n){ return String(n || '').toUpperCase().replace(/[^A-Z\u00C0-\u024F' .-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80); }
// First and last name (2 words, 3+ letters in all) — the photo ID is checked against it at delivery.
function trvNameOk(n){ n = trvNorm(n); return n.length >= 3 && n.indexOf(' ') > 0; }
// The return on file is offered ("Yes, Fri 12/12") only when it is after the flight out the guest is on now and
// not in the past (critique C #2: a frequent flyer's LAST trip came back 12/08). ISO dates; out may be ''.
function mkRetOk(ret, out, today){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ret || ''))) return false;
  if (today && ret < today) return false;
  if (out && ret <= out) return false;
  return true;
}
// AE04 (aeroporto #4): "5:15" typed means 5:15 PM for every Makers/Ascend arrival at FXE — no flight lands 1–6 AM.
// Hours 01–06 are asked (AM or PM?); others pass as typed. "HH:MM" in, true when a question is needed.
function depTimeAsk(hhmm){ var m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '')); return !!m && +m[1] >= 1 && +m[1] <= 6; }
function depTimePm(hhmm){ var m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '')); return m ? ('0' + (+m[1] + 12)).slice(-2) + ':' + m[2] : hhmm; }
function depTime12(hhmm){ var m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || '')); if (!m) return ''; var h = +m[1]; return ((h + 11) % 12 + 1) + ':' + m[2] + ' ' + (h < 12 ? 'AM' : 'PM'); }
