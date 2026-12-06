// Makers luggage sheet reader (owner 2026-12-06). Runs in a logged-in SharePoint tab (later: Mac mini).
// Every 2 min: download the workbook, count per flight of TODAY how many rows are checked (arrived) and how many
// rows have a passenger. Sends ONLY those numbers. Names are read in memory to count and never leave this tab.
(function(){
  if (window.__bagsBot && window.__bagsBot.timer) clearInterval(window.__bagsBot.timer);
  var SB = 'https://sfewtirvqhrpanwhbchd.supabase.co', ANON = '__ANON__', KEY = '__KEY__';
  var FILE = '/personal/jennifer_makersair_com/_layouts/15/download.aspx?UniqueId=8A35EE50-25FB-4D54-9688-7050874F2E72';
  var SHEETS = ['Hangar 18', 'Hangar 19', 'ASCEND'];
  var bot = window.__bagsBot = { runs: 0, ok: 0, last: null, err: null, flights: 0 };
  async function unzip(buf){
    var dv = new DataView(buf), u8 = new Uint8Array(buf), e = buf.byteLength - 22;
    while (e > 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), ents = {};
    for (var i = 0; i < n; i++){
      var m = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true), fl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      ents[new TextDecoder().decode(u8.slice(p + 46, p + 46 + fl))] = { m: m, cs: cs, off: off }; p += 46 + fl + xl + cl;
    }
    return async function(name){
      var x = ents[name]; if (!x) return null;
      var a = x.off + 30 + dv.getUint16(x.off + 26, true) + dv.getUint16(x.off + 28, true), data = u8.slice(a, a + x.cs);
      if (x.m === 0) return new TextDecoder().decode(data);
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }
  function ent(s){ return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
  function hhmm(v){
    if (v == null || v === '') return '';
    var n = Number(v);
    if (isFinite(n) && n > 0 && n < 1){ var mins = Math.round(n * 1440); return ('0' + Math.floor(mins / 60)).slice(-2) + ':' + ('0' + mins % 60).slice(-2); }
    var m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?\s*[Mm]?/.exec(String(v)); if (!m) return '';
    var h = +m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0); return ('0' + h).slice(-2) + ':' + (m[2] || '00');
  }
  function todayET(){ var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()); return p; }
  function serialOf(iso){ return Math.floor((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000); }
  function dateCell(v){
    var n = Number(v); if (isFinite(n) && n > 45000 && n < 48000) return Math.floor(n);
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v || '').trim()); if (!m) return null;
    return serialOf(m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2));
  }
  async function run(){
    bot.runs++;
    try {
      var r = await fetch(FILE, { credentials: 'include', cache: 'no-store' });
      if (!r.ok || !/spreadsheetml/.test(r.headers.get('content-type') || '')) throw new Error('sheet download ' + r.status + ' (signed out?)');
      var read = await unzip(await r.arrayBuffer());
      var ss = [...(await read('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(function(m){ return ent([...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(function(x){ return x[1]; }).join('')); });
      var wb = await read('xl/workbook.xml'), rels = await read('xl/_rels/workbook.xml.rels');
      var day = todayET(), ser = serialOf(day), out = [];
      for (var s of SHEETS){
        var sm = new RegExp('<sheet [^>]*name="' + s + '"[^>]*r:id="([^"]+)"').exec(wb); if (!sm) continue;
        var tm = new RegExp('<Relationship [^>]*Id="' + sm[1] + '"[^>]*Target="([^"]+)"').exec(rels) || new RegExp('<Relationship [^>]*Target="([^"]+)"[^>]*Id="' + sm[1] + '"').exec(rels); if (!tm) continue;
        var xml = await read('xl/' + tm[1].replace(/^\/?xl\//, '')); if (!xml) continue;
        var cur = null;
        for (var rm of xml.matchAll(/<row [^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)){
          var c = {};
          for (var cm of rm[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
            var t = (/t="(\w+)"/.exec(cm[2]) || [])[1], v = (/<v>([^<]*)<\/v>/.exec(cm[3] || '') || [])[1];
            if (t === 's' && v != null) v = ss[+v]; else if (t === 'inlineStr') v = ent((/<t[^>]*>([^<]*)/.exec(cm[3] || '') || [])[1] || '');
            c[cm[1]] = { t: t, v: v };
          }
          var b = c.B && c.B.v, d = b != null ? dateCell(b) : null;
          if (d){ cur = d === ser ? { sheet: s, start: +rm[1], info: [], arrived: 0, listed: 0 } : null; if (cur) out.push(cur); }
          if (!cur) continue;
          if (b != null && String(b).trim() && +rm[1] - cur.start < 3) cur.info.push(String(b).trim());
          var name = c.C && c.C.v != null && String(c.C.v).trim();
          if (name && !/passenger name/i.test(name)){ cur.listed++; if (c.A && (c.A.v === '1' || c.A.v === 'TRUE')) cur.arrived++; }
        }
      }
      // Under the date: the flight number (digits only) and the time (has ':' or AM/PM), in any order.
      var rows = out.map(function(x){
        var fl = x.info.slice(1).filter(function(v){ return /^\d{1,5}$/.test(v); })[0] || '';
        var tm = x.info.slice(1).filter(function(v){ return /[:]|[ap]\.?m/i.test(v) || (isFinite(+v) && +v > 0 && +v < 1); })[0] || '';
        return { sheet: x.sheet, flight: fl, time: hhmm(tm), arrived: x.arrived, listed: x.listed };
      }).filter(function(x){ return x.flight && x.listed > 0; });
      var pr = await fetch(SB + '/rest/v1/rpc/airvalet_makers_bags_push', { method: 'POST',
        headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_key: KEY, p_day: day, p_rows: rows }) });
      if (!pr.ok) throw new Error('push ' + pr.status);
      bot.ok++; bot.flights = rows.length; bot.err = null; bot.last = new Date().toLocaleTimeString();
    } catch (e) { bot.err = String(e && e.message || e); bot.last = new Date().toLocaleTimeString(); }
  }
  run(); bot.timer = setInterval(run, 120000);
})();
