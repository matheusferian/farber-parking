// AirValet by Farber Parking passenger portal — plain JS, no framework, no cookies.
// Data: POST { t } → valet-pass. Requests: POST { t, action: 'request', … }.
// Every request is a REQUEST: the team confirms; nothing changes on its own.
(function () {
  'use strict';
  var API = (document.querySelector('meta[name="airvalet-pass-api"]') || {}).content || '';
  // Owner 2026-11-17: SMS links are /p/<token> (same as the approved A2P sample — carriers filtered some /a#
  // links); /a#<token> links already sent keep working.
  var tokenFromUrl = function () {
    var h = String(location.hash || '').replace(/^#/, '');
    if (h) return h;
    var m = /^\/p\/([A-Za-z0-9]{17})\/?$/.exec(location.pathname);
    return m ? m[1] : '';
  };
  var TOKEN = tokenFromUrl();
  // Critic 12/09: /p/<token> stays in the address bar, history and copied links. Swap it for /a#<token>
  // (same pass, the fragment never reaches a server). The SMS link itself stays /p/ (owner 11/17).
  if (TOKEN && /^\/p\//.test(location.pathname)) { try { history.replaceState(null, '', '/a' + location.search + '#' + TOKEN); } catch (e) { /* keep the URL */ } }
  var app = document.getElementById('app');
  var sheetBg = document.getElementById('sheetBg');
  var sheet = document.getElementById('sheet');
  var hero = document.getElementById('hero');
  // Owner preview (2026-11-10), test ticket 1110-10 only: 3D Caravan climbing + floating chat button.
  var PREVIEW = false;
  var CLIMB = 'M -130 90 C -20 90, 100 84, 200 62 S 380 16, 540 0';
  var DESCEND = 'M -130 0 C -30 0, 80 18, 170 50 S 330 76, 540 78';
  var pass = null;
  var lastFocus = null;
  var form = {};           // current sheet state
  var VALET_PHONE_FALLBACK = '(954) 352-1010'; // printed on the customer ticket
  // Intro film (cine/cinematic-v1.js): one switch; false = never plays.
  // OFF 2026-10-26 (owner): p3 films carry a 'PROVISIONAL MEDIA · NOT FINAL' badge.
  var CINEMATIC_ON = false, CINEMATIC_VERSION = 'p3', cineTried = false;
  // Valet Terms (owner 2026-10-27, decision 10): no page exists until the attorney
  // approves the text. terms.html is the SMS terms — never link it as Valet Terms.
  var VALET_TERMS_URL = '';
  var GRATUITY_COPY = 'Valet service is complimentary. If you want to thank the team, you can leave a gratuity.';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tel(p) { return 'tel:' + String(p || '').replace(/[^0-9+]/g, ''); }
  function sms(p) { return 'sms:' + String(p || '').replace(/[^0-9+]/g, ''); }
  function clientKey() {
    var b = new Uint8Array(18); crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fmtDate(ret) {
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(ret || ''));
    if (!m) return null;
    var d = new Date(+m[3], +m[1] - 1, +m[2], 12);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function fmtIsoDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], 12).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function fmtTime(t) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return null;
    var h = +m[1];
    return ((h + 11) % 12 + 1) + ':' + m[2] + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  // The valet works on Florida time: "today" is the ET date, whatever the phone's zone.
  function todayIso() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch (e) {
      var d = new Date(); var z = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
    }
  }
  function hoursText(h) {
    if (!h || typeof h !== 'object') return '';
    var days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    var vals = days.map(function (d) { return Array.isArray(h[d]) && h[d].length === 2 ? fmtTime(h[d][0]) + ' – ' + fmtTime(h[d][1]) : null; });
    if (vals.every(function (v) { return v === null; })) return '';
    // Times never break inside ("5:30 PM" stays on one line).
    if (vals.every(function (v) { return v === vals[0]; })) return 'Valet hours: every day, ' + vals[0].replace(' – ', ' to ').replace(/ (AM|PM)/g, '\u00a0$1');
    var names = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
    return 'Valet hours: ' + days.map(function (d, i) { return names[d] + ' ' + (vals[i] || 'closed'); }).join(' · ');
  }

  // Critic 12/09: a hung API must not leave "Loading your valet pass…" forever — give up after 15 s (photo 30 s);
  // load() then shows "No connection" with Try again, or keeps an open pass with the quiet stale note.
  async function post(body, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 15000) : null;
    var res;
    try { res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined }); }
    finally { if (timer) clearTimeout(timer); }
    var data = null; try { data = await res.json(); } catch (e) { data = null; }
    return { status: res.status, data: data };
  }

  async function load() {
    var r;
    try { r = await post({ t: TOKEN }); } catch (e) { r = null; }
    if (r && r.data && r.data.state === 'ok') {
      pass = r.data.pass; lastOk = new Date();
      // Critic P3: a gratuity link is only ever an https page (never javascript:, data:, http:).
      if (pass && pass.gratuity_url && !/^https:\/\//i.test(pass.gratuity_url)) pass.gratuity_url = null;
      // Audit 2026-11-06 (#34): nothing changed → keep the page as it is (screen readers keep their place,
      // open "How to get there" steps stay open). Only the quiet "could not refresh" note goes away.
      var sig = JSON.stringify(pass);
      if (sig === lastSig && app.querySelector('main')) { var st0 = document.getElementById('stale'); if (st0) st0.remove(); return; }
      lastSig = sig;
      await tokenHash();
      render();
      checkLandedHistory();
      if (retried) { retried = false; var bs = app.querySelector('.bp-status'); if (bs) { bs.setAttribute('tabindex', '-1'); bs.focus(); } }
      loadPhoto();
      startIntro();
      return;
    }
    if (r && r.data && r.data.state && r.data.state !== 'error' && r.status !== 429 && r.data.state !== 'limited') {
      // Link revoked or expired: stop refreshing (a forgotten tab must not count failures).
      pass = null;
      return renderMessage('This valet link is not active', 'Questions about your car? Call our valet team at ' + VALET_PHONE_FALLBACK + '.');
    }
    // Temporary problem: an open pass stays on screen with a quiet note.
    if (pass) return showStale(!r ? 'Offline' : 'Could not refresh');
    // Critic 12/09: every dead end also gives the valet phone.
    var call = ' Or call our valet team at ' + VALET_PHONE_FALLBACK + '.';
    if (!r) return renderMessage('No connection', 'Check your connection and try again.' + call, true);
    if (r.status === 429 || (r.data && r.data.state === 'limited')) return renderMessage('Too many attempts', 'Please wait a few minutes and try again.' + call, true);
    renderMessage('Something went wrong', 'Please try again in a moment.' + call, true);
  }
  var lastOk = null, lastSig = null;
  // Car photo (2026-11-06): fetched once per page through valet-pass (token-checked), shown from a blob URL.
  var photoUrl = null, photoTried = false, photoFailed = false;
  async function loadPhoto() {
    if (photoTried || !pass || !pass.has_photo) return;
    photoTried = true;
    try {
      var r = await post({ t: TOKEN, action: 'photo' }, 30000);
      var b64 = r && r.data && r.data.state === 'ok' ? r.data.image : null;
      if (!b64) { photoFailed = true; render(); return; }
      var bin = atob(b64), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      photoUrl = URL.createObjectURL(new Blob([arr], { type: 'image/jpeg' }));
      render();
    } catch (e) { photoFailed = true; render(); /* the pass works without the photo */ }
  }
  function showStale(what) {
    var el = document.getElementById('stale');
    if (!el) { el = document.createElement('p'); el.id = 'stale'; el.className = 'stale'; el.setAttribute('role', 'status'); var host = app.querySelector('main') || app; host.insertBefore(el, host.firstChild); }
    el.textContent = what + (lastOk ? ' \u2014 last updated ' + lastOk.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '') + '.';
  }

  // At most once per page load (the 30 s refresh never replays it); the film
  // itself plays only the first time this link is opened on the device.
  function startIntro() {
    if (cineTried || !CINEMATIC_ON || !pass) return;
    // Re-check 3: the film's script (9 kB) is fetched only when the switch is on, not on every load.
    if (!window.MAVCinematic) {
      if (document.getElementById('cineJs')) return;
      var sc = document.createElement('script'); sc.id = 'cineJs'; sc.src = '/cine/cinematic-v1.js'; sc.onload = startIntro;
      document.head.appendChild(sc); return;
    }
    cineTried = true;
    var kind = pass.status === 'DELIVERED' ? null
      : ((pass.status === 'READY' && !dayTripEarly(pass)) || pass.status === 'CUSTOMS_CONFIRMED' || isReturning(pass)) ? 'RETURN' : 'DEPARTURE';
    if (kind) window.MAVCinematic.start({ kind: kind, v: CINEMATIC_VERSION }, TOKEN, '/cine/');
  }

  function renderMessage(title, text, retry) {
    setHero(null);
    app.innerHTML = '<div class="center"><img src="/assets/logo-icon.png" alt="AirValet by Farber Parking" width="64" height="64">' +
      '<h2 tabindex="-1">' + esc(title) + '</h2><p class="muted">' + esc(text) + '</p>' +
      (retry ? '<button class="btn quiet" type="button" id="retry">Try again</button>' : '') + '</div>';
    // After Try again, focus lands on the new message (it went to BODY before).
    if (retried) { retried = false; var h = app.querySelector('.center h2'); if (h) h.focus(); }
    var b = document.getElementById('retry'); if (b) b.addEventListener('click', retryLoad);
  }
  // Critic 12/09: Try again answers at once ("Loading…") instead of looking dead until the 15 s timeout.
  var retried = false;
  function retryLoad() {
    retried = true;
    app.innerHTML = '<div class="center" role="status"><p class="muted" tabindex="-1">Loading your valet pass\u2026</p></div>';
    var l = app.querySelector('.center p'); if (l) l.focus();
    load();
  }

  // ── Hero (Concept C, approved 2026-10-11) ──
  // Static markup in pass.html: never re-created, so the flight plays once per
  // page load. Only its text and state classes change; a class that is already
  // set never restarts an animation. The flight starts with the first pass
  // (state known); DELIVERED (first load or a real change) departs once.
  function setHero(p) {
    var h1 = document.getElementById('hello'), sub = document.getElementById('helloSub');
    if (!p) { h1.hidden = true; sub.hidden = true; return; }
    var done = p.status === 'DELIVERED';
    // Owner rule 2026-12-08: never show the passenger's name (the phone may belong to another family member).
    var t = done ? 'Thank you.' : 'Welcome.';
    var st = done ? 'Your car has been delivered.' : 'Your valet pass \u00b7 AirValet by Farber Parking';
    if (h1.textContent !== t) h1.textContent = t;
    if (sub.textContent !== st) sub.textContent = st;
    h1.hidden = false; sub.hidden = false;
    // Owner preview 2026-11-10: the Makers Caravan 3D (no tail number) instead of the drawing,
    // only on the owner's test ticket until approved. Swapped before the flight starts.
    // Owner 2026-11-12: approved on his test pass (1110-10) — now for every guest.
    PREVIEW = true;
    if (PREVIEW && !hero.querySelector('.plane .p3d')) {
      var pl = hero.querySelector('.plane');
      if (pl) { pl.classList.add('plane3d'); pl.insertAdjacentHTML('beforeend', '<span class="p3d-w"><span class="p3d-t"><img class="p3d" data-src="/assets/makers-caravan-3d.webp" crossorigin="anonymous" alt="" width="900" height="393" decoding="async"><span class="prop3d"></span></span></span>'); }
      // A real climb (owner: "the line is straight"): the dotted line and the flight rise to the right.
      // Return day (owner 2026-11-10): the guest is flying back, so the Caravan comes down to land instead.
      var landing = !done && !!p.return_date && fmtDate(p.return_date) === fmtIsoDate(todayIso());
      Array.prototype.forEach.call(hero.querySelectorAll('.route path'), function (el) { el.setAttribute('d', landing ? DESCEND : CLIMB); });
      hero.classList.toggle('landing', landing);
    }
    // Re-check 3 (LCP): the car photo is the largest paint; on a slow line the 47 kB plane used to share the
    // bandwidth with it. The plane is fetched once the photo is in (or failed, or there is none), at most 2.5 s
    // after the first pass; the flight starts when the plane has loaded (never an empty plane flying).
    if (!p.has_photo || photoUrl || photoFailed) startPlane();
    else if (!planeTimer) planeTimer = setTimeout(startPlane, 2500);
    if (!hero.querySelector('img.p3d[data-src]') && planeLoaded && !hero.classList.contains('go')) hero.classList.add('go');
    if (hero.classList.contains('done') !== done) hero.classList.toggle('done', done);
  }
  var planeTimer = null, planeLoaded = false;
  function startPlane() {
    var img = hero.querySelector('img.p3d[data-src]'); if (!img) return;
    var go = function () {
      planeLoaded = true;
      var t = img.parentNode;   // the glint's mask uses the same file, so it is added after the plane is in cache
      if (t && !t.querySelector('.glint')) img.insertAdjacentHTML('afterend', '<span class="glint" aria-hidden="true"></span>');
      if (pass || hero.classList.contains('done')) hero.classList.add('go');
    };
    img.onload = go;
    img.onerror = function () { var pl = hero.querySelector('.plane'); if (pl) pl.classList.remove('plane3d'); planeLoaded = true; hero.classList.add('go'); };
    img.src = img.getAttribute('data-src'); img.removeAttribute('data-src');
    if (img.complete && img.naturalWidth) go();
  }
  // Progress line: Checked in → Parked → Ready → Delivered (Customs counts as Ready).
  // Day trip at Hangar 19 is READY automatically from check-in (same day); only the team's Ready counts here.
  function dayTripEarly(p) { return !!p.day_trip && p.status === 'READY' && !p.ready_by_staff && !p.key_with_guest; }
  function progress(p) {
    var at = p.status === 'DELIVERED' ? 3 : ((p.status === 'READY' && !dayTripEarly(p)) || p.status === 'CUSTOMS_CONFIRMED') ? 2 : 1;
    var names = ['Checked in', 'Parked', 'Ready', 'Delivered'];
    // Owner 2026-11-10 (preview): once the check-in is done (hangar set, tags printed) the car IS parked —
    // Checked in and Parked both checked, Ready and Delivered still to come (no step highlighted yet).
    if (PREVIEW && at === 1 && !(p.day_trip && p.key_with_guest)) {
      return '<ol class="tl tl-1" aria-label="Progress">' + names.map(function (n, i) {
        return '<li class="' + (i < 2 ? 'done' : '') + '"' + (i === 1 ? ' aria-current="step"' : '') + '><span class="dot" aria-hidden="true"></span>' + n + '</li>';
      }).join('') + '</ol>';
    }
    // Day trip, key handed to the guest at drop-off (owner 2026-11-06): no Ready / Delivered steps.
    if (p.day_trip && p.key_with_guest && p.status !== 'DELIVERED') { names = ['Checked in', 'Parked', 'Key handed over']; at = 3; }
    return '<ol class="tl tl-' + at + (names.length === 3 ? ' tl-n3' : '') + '" aria-label="Progress">' + names.map(function (n, i) {
      var c = i < at || (at === 3) ? 'done' : i === at ? 'now' : '';
      return '<li class="' + c + '"' + (i === at ? ' aria-current="step"' : '') + '><span class="dot" aria-hidden="true"></span>' + n + '</li>';
    }).join('') + '</ol>';
  }

  // ── Valet pass (boarding-pass layout, 2026-10-25; Concept C cards 2026-10-27) ──
  // Day trip (owner 2026-11-06): back the same day; tell the guest which hangar to come back to.
  function dayTripLine(p, lead) {
    // Owner 2026-11-06: same wording as the team's standard Welcome Back message.
    var h = esc(p.day_trip_hangar || 'Hangar 19');
    return 'After clearing U.S. Customs, please remain with your pilots and return to Makers Air at ' + h + ', where your vehicle will be ready and waiting for you.' +
      '';
  }
  // Owner 2026-12-09: Makers guests always go back with their pilots to Hangar 19 (the car is never at
  // Customs unless the team arranged it in advance); Ascend flights always get the car at U.S. Customs.
  var PILOTS_LINE = 'After U.S. Customs, stay with your pilots and return with them to Hangar\u00a019.';
  var ASCEND_LINE = 'Your car will be at U.S. Customs. An Ascend team member will hand you your key.';
  // The API sends TO_BE_CONFIRMED only for Ascend returns not yet confirmed by the team (return_operator ASCEND).
  function isAscend(p) { return p.pickup === 'CUSTOMS_ASCEND' || p.pickup === 'TO_BE_CONFIRMED'; }
  function h19ReturnDay(p) {
    return p.pickup === 'HANGAR_19' && !p.lockbox && !p.day_trip &&
      (p.status === 'READY' || ((p.status === 'PARKED' || !p.status) && (isReturning(p) || returnsToday(p))));
  }
  function statusInfo(p) {
    // Day trip (owner 2026-11-06): never "A/C running / luggage" — no luggage, and the
    // passenger may already have the key. Staff Ready still shows "Ready" when the team has the key.
    if (p.status === 'READY' && p.day_trip && !p.lockbox) {
      return { tone: 'ready', word: p.ready_by_staff && !p.key_with_guest ? 'Ready' : 'Day trip', line: dayTripLine(p, 'When you land today, ') };
    }
    if (p.status === 'READY') {
      return { tone: 'ready', word: 'Ready',
        line: p.pickup === 'HANGAR_19'
          ? (p.lockbox ? 'After-hours pickup confirmed by our team.'
            : p.ready_by_staff === false ? 'Your car is at Hangar\u00a019 for your return today.'
            // Owner 2026-12-09: never promise how the car will be ready (no "A/C running"); the surprise is in person.
            : 'Ready at Hangar\u00a019.')
          : isAscend(p) ? ASCEND_LINE
          : 'Your car is ready for your arrival.' };
    }
    if (p.status === 'CUSTOMS_CONFIRMED') {
      return { tone: 'customs', word: 'At Customs',
        line: (p.day_trip && p.key_with_guest) ? 'Your car is waiting for you at U.S. Customs. You already have your key.'
          : p.pickup === 'CUSTOMS_ASCEND'
          ? 'Your car is at U.S. Customs. An Ascend team member will hand you your key.'
          : 'As arranged, your car will be at Customs. When you arrive, reply to our text or call ' + esc(contactValet(p)) + ' for your key.' };
    }
    if (p.status === 'DELIVERED') return { tone: 'done', word: 'Delivered', line: 'Thank you for choosing AirValet by Farber Parking.' };
    if (canLand(p) && hasLanded()) return { tone: 'returning', word: 'Landed', line: isAscend(p) ? 'Thanks. ' + ASCEND_LINE : 'Thanks. Our valet team knows you landed.' };   // owner 12/09: no service promise
    // Staff filled the return flight / arrival time: the guest is on the way back
    // (owner 2026-10-25). "Ready" is still set by staff only.
    if (isReturning(p) && p.day_trip) return { tone: 'returning', word: 'Day trip', line: dayTripLine(p, 'Fly safe. When you land, ') };
    if (isReturning(p)) {
      return { tone: 'returning', word: 'Flying back',
        // Owner 2026-12-09: no service promise (no "help with your luggage"); a busy day may not allow it.
        line: p.pickup === 'HANGAR_19' ? 'Fly safe. We\u2019ll be waiting at Hangar\u00a019.' : isAscend(p) ? 'Fly safe. ' + ASCEND_LINE
          : p.pickup === 'CUSTOMS_EXCEPTION' ? 'Fly safe. As arranged with our team, your car will be at U.S. Customs.' : 'Fly safe. We\u2019ll be waiting for you.' };
    }
    if (p.day_trip) return { tone: 'parked', word: 'Day trip', line: dayTripLine(p, 'When you land today, ') };
    return { tone: 'parked', word: 'Parked', line: 'Your car is parked with us.' +
      (p.pickup === 'HANGAR_19' && !p.lockbox && !h19ReturnDay(p) ? ' ' + PILOTS_LINE
        : isAscend(p) ? ' When you land, it will be at U.S. Customs. An Ascend team member will hand you your key.'
        : p.pickup === 'CUSTOMS_EXCEPTION' ? ' As arranged with our team, it will be at U.S. Customs when you land.' : '') };
  }
  var MAKERS_ADDR = '2331 NW 55th Court, Fort Lauderdale';
  function mapsUrl(q) {
    var ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return (ios ? 'https://maps.apple.com/?q=' : 'https://www.google.com/maps/search/?api=1&query=') + encodeURIComponent('Makers Air, ' + q);
  }
  function contactValet(p) { return (p.contacts && p.contacts.valet_phone) || VALET_PHONE_FALLBACK; }
  function isReturning(p) { return (p.status === 'PARKED' || !p.status) && !!(p.return_flight || p.arrival_time); }
  // Critic 12/09: "I've landed" is one tap on today's return card (it was chip + Send in the chat, 3 taps).
  // The tap sends the same chat message as the chip. Re-check 2: it is remembered per pass and per day in
  // localStorage under a SHA-256 of the token (never the token itself), and also read back from the chat
  // history, so reopening the link never asks (or sends) twice.
  var landedBusy = false, landedErr = null, landedCk = null, landedMem = null, landedHash = { tok: null, h: null }, landedChecked = null;
  function landedStore() { try { return JSON.parse(localStorage.getItem('mav-landed') || '{}') || {}; } catch (e) { return {}; } }
  async function tokenHash() {
    if (landedHash.tok === TOKEN) return landedHash.h;
    var h = null;
    try {
      var d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mav-landed|' + TOKEN));
      h = Array.prototype.map.call(new Uint8Array(d).slice(0, 12), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
    } catch (e) { /* no SubtleCrypto: remembered for this page only */ }
    landedHash = { tok: TOKEN, h: h };
    return h;
  }
  function hasLanded() {
    if (landedMem === TOKEN + '|' + todayIso()) return true;
    var h = landedHash.tok === TOKEN ? landedHash.h : null;
    return !!h && landedStore()[h] === todayIso();
  }
  function markLanded() {
    var t = todayIso(); landedMem = TOKEN + '|' + t;
    var h = landedHash.tok === TOKEN ? landedHash.h : null; if (!h) return;
    var st = landedStore(); Object.keys(st).forEach(function (k) { if (st[k] !== t) delete st[k]; });   // only today's entries stay
    st[h] = t;
    try { localStorage.setItem('mav-landed', JSON.stringify(st)); } catch (e) { /* remembered for this page only */ }
  }
  // Once per pass per page: a guest "I landed" sent today (chip, button or another device) counts too.
  async function checkLandedHistory() {
    if (!pass || !canLand(pass) || hasLanded() || landedChecked === TOKEN) return;
    landedChecked = TOKEN;
    try {
      var r = await post({ t: TOKEN, action: 'messages' });
      var list = r && r.data && r.data.state === 'ok' ? (r.data.messages || []) : [];
      var today = new Date().toDateString();
      var hit = list.some(function (m) { return m.from === 'guest' && /^\s*i(\u2019|')?(ve| have)? landed\b/i.test(m.body || '') && new Date(m.at).toDateString() === today; });
      if (hit && pass && canLand(pass)) { markLanded(); render(); }
    } catch (e) { /* the button stays */ }
  }
  function returnsToday(p) { return !!p.return_date && fmtDate(p.return_date) === fmtIsoDate(todayIso()); }
  function canLand(p) { return (p.status === 'PARKED' || !p.status) && p.chat_enabled && returnsToday(p) && !p.lockbox; }
  async function sendLanded() {
    if (landedBusy) return;
    landedBusy = true; landedErr = null; if (!landedCk) landedCk = clientKey(); render();
    try {
      var r = await post({ t: TOKEN, action: 'send', body: 'I landed', ck: landedCk });
      var res = r.data && r.data.result;
      if (r.data && r.data.state === 'expired') { landedBusy = false; return load(); }
      if (res === 'OK') { markLanded(); landedCk = null; }
      else if (r.status === 429 || res === 'LIMITED') landedErr = 'Please wait a moment, or call our valet team at ' + contactValet(pass) + '.';
      else landedErr = 'Could not send. Please try again or call our valet team at ' + contactValet(pass) + '.';
    } catch (e) { landedErr = 'No connection. Please try again or call our valet team at ' + contactValet(pass) + '.'; }
    landedBusy = false; render();
    var f = document.querySelector(landedErr ? '[data-landed]' : '.bp-status'); if (f) { if (!landedErr) f.setAttribute('tabindex', '-1'); f.focus(); }
  }
  // "Black MERCEDES GLE" → "Black Mercedes GLE" (short / numbered model codes stay upper case).
  function niceVehicle(v) {
    return String(v || '').split(/\s+/).map(function (w) {
      return /\d/.test(w) || w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(' ');
  }
  function pickupText(p) {
    if (p.status === 'CUSTOMS_CONFIRMED') return 'Customs';
    if (p.day_trip && p.pickup === 'HANGAR_19') return p.day_trip_hangar || 'Hangar 19';
    if (p.pickup === 'HANGAR_19') return 'Hangar 19';
    if (p.pickup === 'CUSTOMS_EXCEPTION' || isAscend(p)) return 'Customs';
    if (p.pickup === 'OTHER' && p.lockbox) return 'Hangar 19';   // owner 2026-11-28: other airline + after-hours lockbox
    return '';
  }

  // The guest's own ticket number, small, at the foot of the pass (owner 2026-10-26).
  function ticketLine(p) {
    return p.ticket ? '<p class="pass-ticket">Ticket number for your reference: <strong>' + esc(p.ticket) + '</strong></p>' : '';
  }

  // ── Valet pass v3 (mockup 2026-11-06): one boarding pass — status on top, a perforation,
  // and the stub with Pickup / Return / Key / Ticket. Day trip = the three return steps.
  function ticketQrBlock(t) {
    return '<div class="bp-qr"><div class="qr-tile" id="ticketQr" data-t="' + esc(t) + '" aria-hidden="true"></div>' +
      '<p class="qr-num"><span class="sr">Ticket </span>' + esc(t) + '</p><p class="qr-k">Ticket \u00b7 Show at pickup</p></div>';
  }
  // The QR library (local file, no network beyond our own site) loads only when a ticket QR is on screen.
  function drawTicketQr() {
    var el = document.getElementById('ticketQr'); if (!el) return;
    if (!window.AVQR) {
      if (document.getElementById('qrJs')) return;
      var sc = document.createElement('script'); sc.id = 'qrJs'; sc.src = '/vendor/qrcode-core-1.5.4.js'; sc.onload = drawTicketQr;
      document.head.appendChild(sc); return;
    }
    var t = el.getAttribute('data-t') || ''; if (!t || el.getAttribute('data-done') === t) return;
    var q; try { q = window.AVQR.create(t, { errorCorrectionLevel: 'M' }); } catch (e) { return; }
    var n = q.modules.size, d = q.modules.data, path = '', pad = 2;
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (d[y * n + x]) path += 'M' + (x + pad) + ' ' + (y + pad) + 'h1v1h-1z';
    var w = n + pad * 2;
    el.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + w + '" shape-rendering="crispEdges" focusable="false"><rect width="' + w + '" height="' + w + '" fill="#F6F4EF"/><path d="' + path + '" fill="#0E0E0D"/></svg>';
    el.setAttribute('data-done', t);
  }
  function stubField(k, v, soft, extra) {
    return '<div class="sf"><p class="k">' + k + '</p><p class="v' + (soft ? ' v-soft' : '') + '">' + v + '</p>' + (extra || '') + '</div>';
  }
  function passCard(p) {
    var st = statusInfo(p), done = p.status === 'DELIVERED', day = !!p.day_trip && !done && !p.lockbox;   // audit #38: lockbox wins
    var dayToday = day && fmtDate(p.return_date) === fmtIsoDate(todayIso());
    // 2026-11-06: a day trip back with Ascend / through Customs (rare) never gets the Hangar 19 steps.
    var dayH19 = day && p.pickup === 'HANGAR_19';
    var dayCustoms = day && !dayH19;
    var hangar = esc(p.day_trip_hangar || 'Hangar 19');
    // Owner 2026-12-09: the Hangar 19 rule box on the return day. On short phones the card gets compact
    // (pass.css) so Pickup / Return stay on the first screen.
    var pilots = !done && p.status !== 'CUSTOMS_CONFIRMED' && h19ReturnDay(p);
    var html = '<section class="bp tone-' + st.tone + (day ? ' is-day' : '') +
      (pilots ? ' has-pilots' + (canLand(p) && hasLanded() ? '' : ' pl-quiet') : '') + '" aria-label="Your valet pass">';
    if (p.has_photo && !photoUrl && !photoFailed && !done) html += '<figure class="bp-photo ph" aria-hidden="true"></figure>';
    // Critic 12/09: a photo that fails keeps its space (the page used to jump up ~198 px).
    if (p.has_photo && !photoUrl && photoFailed && !done) html += '<figure class="bp-photo ph fail"><p>Car photo not available right now.</p></figure>';
    // Re-check 3: tap the photo to see it whole (on short phones it is cropped to a strip).
    if (p.has_photo && photoUrl && !done) html += '<figure class="bp-photo"><button class="bp-photo-btn" type="button" data-open="photo" aria-label="Enlarge the photo of your car"><img src="' + photoUrl + '" alt="Your ' + (p.vehicle ? esc(niceVehicle(p.vehicle)) : 'car') + ', parked by our valet team" width="1200" height="672"></button></figure>';
    html += '<div class="bp-top">' +
      '<p class="bp-status">' + esc(st.word) + '</p>' +
      '<h2 class="bp-car">' + (p.vehicle ? esc(niceVehicle(p.vehicle)) : 'Vehicle details coming soon') + '</h2>';
    if (done) {
      html += (p.tip_thanks
        ? '<p class="bp-line">Thank you for the gratuity. The team appreciates it. See you on your next trip.</p>'
        : '<p class="bp-line">Thank you for choosing us. See you on your next trip.</p>') +
        '<p class="bp-sign">Your AirValet team \u00b7 Farber Parking</p>';
    } else if (dayCustoms && p.status !== 'CUSTOMS_CONFIRMED') {
      // Re-check 6: an Ascend day trip not yet confirmed (TO_BE_CONFIRMED) is Customs too, never Hangar 19.
      html += '<p class="bp-line">' + (isAscend(p) || p.pickup === 'CUSTOMS_EXCEPTION'
        ? 'When you land' + (dayToday ? ' today' : '') + ', your car will be waiting for you at U.S. Customs.' +
          (p.key_with_guest ? ' You already have your key.' : isAscend(p) ? ' An Ascend team member will hand you your key.' : '')
        : st.line) + '</p>';
    } else if (dayH19 && p.status !== 'CUSTOMS_CONFIRMED') {
      html += '<p class="bp-line">' + (dayToday ? 'When you land today:' : 'When you land:') + '</p>' +
        '<ol class="bp-steps"><li>Clear U.S. Customs.</li><li>Remain with your pilots.</li><li>Return with them to Makers Air at ' + hangar + '.</li></ol>' +
        '<p class="bp-warn">Please do not exit through the U.S. Customs terminal. Transportation back to Makers Air is not available from that location.</p>';
    } else {
      html += '<p class="bp-line">' + st.line + '</p>';
      // Owner 2026-12-09: on the return day the Hangar 19 rule is shown, never folded away.
      if (pilots) html += '<p class="bp-warn bp-pilots">' + PILOTS_LINE + ' Your car will not be at Customs.</p>';
    }
    if (canLand(p) && !hasLanded()) {
      html += '<button class="btn primary bp-landed" type="button" data-landed' + (landedBusy ? ' disabled' : '') + '>' + (landedBusy ? 'Sending\u2026' : 'I\u2019ve landed') + '</button>' +
        (landedErr ? '<p class="err" role="alert">' + esc(landedErr) + '</p>' : '');
    }
    html += progress(p) + '</div>';
    html += '<div class="bp-perf" aria-hidden="true"></div><div class="bp-stub">';
    if (done) {
      html += '<div class="bp-grid">' + stubField('Ticket', esc(p.ticket || '')) + '</div>';
      return html + '</div></section>';
    }
    var date = fmtDate(p.return_date), time = fmtTime(p.return_time), place = dayH19 ? hangar : pickupText(p);
    var steps = p.pickup === 'HANGAR_19' && p.status === 'PARKED' && !day && !h19ReturnDay(p);
    // Owner 2026-12-08: no return date on file → one big "Set your return date" button (same request as Change return).
    // Only for guests NOT flying back with Makers Air: Makers returns come from the Makers system (makers-sync).
    var makersReturn = p.pickup === 'HANGAR_19' || p.pickup === 'CUSTOMS_EXCEPTION';
    var askReturn = !day && !date && !makersReturn && p.requests_enabled && !p.pending_return;
    html += '<div class="bp-grid">' +
      stubField('Pickup', place ? esc(place) : 'To be confirmed', !place,
        steps ? '<button class="link" type="button" id="howBtn" aria-expanded="false" aria-controls="howSteps">How to get there</button>' : '') +
      stubField('Return', dayToday ? 'Today' : (date ? esc(date) : 'Not set yet'), !dayToday && !date,
        (date && time && !p.arrival_time ? '<p class="v2">' + esc(time) + '</p>' : '') +
        (p.requests_enabled && !askReturn ? '<button class="link" type="button" data-open="return">Change return</button>' : ''));
    var arr = fmtTime(p.arrival_time);
    // Owner 2026-12-10: no flight number on the Pass (it can be wrong); the arrival time stays.
    if (arr) html += stubField('Arrives', esc(arr));
    if (day) html += stubField('Key', p.key_with_guest ? 'With you' : 'With our team');
    // Owner 2026-12-10: the ticket as a QR with the number under it, to show at pickup. Visual for now:
    // it holds only the ticket number (no link); a staff scanner can read it later.
    html += (p.ticket ? '</div>' + ticketQrBlock(p.ticket) : stubField('Ticket', '') + '</div>');
    if (askReturn) html += '<button class="btn primary bp-set" type="button" data-open="setreturn">Set your return date</button>' +
      '<p class="muted bp-set-why">So our team knows when you land.</p>';   // owner 12/09: no promise about the car
    if (steps) {
      html += '<ol class="steps howto" id="howSteps" hidden>' +
        '<li>Land with Makers Air</li><li>Complete Customs</li><li>Go back to your pilots and aircraft</li><li><strong>Walk to Hangar 19</strong></li></ol>';
    }
    var pend = p.pending_return;
    if (pend) html += '<p class="pending">Change requested: ' + esc(fmtIsoDate(pend.date) || '') + (pend.time ? ', ' + esc(fmtTime(pend.time)) : '') +
      (pend.carrier ? ' with ' + esc(pend.carrier) : '') + '. Waiting for our team to confirm.</p>';
    return html + '</div></section>';
  }
  // Owner 2026-11-21 (Bonutti: father + daughter, 2 cars, one phone): the guest's other cars still with us,
  // same phone. Facts only (car, pickup, return, flight, ticket); requests and chat stay on this pass.
  // Per-guest notice box (owner 2026-12-09: after-hours pickup by lockbox). Only this guest's own
  // text from the server; the video link must be our public guest-media bucket, nothing else.
  var NOTICE_VIDEO_RE = /^https:\/\/sfewtirvqhrpanwhbchd\.supabase\.co\/storage\/v1\/object\/public\/guest-media\/[A-Za-z0-9_-]{6,64}\.mp4$/;
  function noticeBox(p) {
    var n = p.notice;
    if (!n || typeof n.title !== 'string' || typeof n.body !== 'string') return '';
    var v = typeof n.video_url === 'string' && NOTICE_VIDEO_RE.test(n.video_url) ? n.video_url : '';
    return '<section class="card notice" aria-label="' + esc(n.title) + '"><h2 class="notice-t">' + esc(n.title) + '</h2>' +
      '<p class="note-text">' + esc(n.body) + '</p>' +
      (v ? '<a class="btn primary green" href="' + esc(v) + '" target="_blank" rel="noopener">\u25B6\uFE0E ' + esc(n.video_label || 'Watch the video') + '</a>' : '') +
      '</section>';
  }

  function otherCars(p) {
    var list = Array.isArray(p.other_cars) ? p.other_cars : [];
    if (!list.length) return '';
    var html = '<h2 class="others-h">' + (list.length === 1 ? 'Your other car with us' : 'Your other cars with us') + '</h2>';
    list.forEach(function (o) {
      var q = { status: 'PARKED', pickup: o.pickup, return_flight: o.return_flight, arrival_time: o.arrival_time };
      var st = statusInfo(q), place = pickupText(q), date = fmtDate(o.return_date), arr = fmtTime(o.arrival_time);
      html += '<section class="bp bp-other tone-' + st.tone + '" aria-label="Your other car">' +
        '<div class="bp-top"><p class="bp-status">' + esc(st.word) + '</p>' +
        '<h3 class="bp-car">' + (o.vehicle ? esc(niceVehicle(o.vehicle)) : 'Vehicle details coming soon') + '</h3></div>' +
        '<div class="bp-perf" aria-hidden="true"></div><div class="bp-stub"><div class="bp-grid">' +
        stubField('Pickup', place ? esc(place) : 'To be confirmed', !place) +
        stubField('Return', date ? esc(date) : 'Not set yet', !date) +
        (arr ? stubField('Arrives', esc(arr)) : '') +
        stubField('Ticket', esc(o.ticket || '')) + '</div></div></section>';
    });
    return html;
  }
  // The farewell card reuses the hero aircraft drawing (one source of truth).
  function planeSvg() { var s = hero.querySelector('.plane svg'); return s ? s.outerHTML : ''; }

  // Gratuity (owner 2026-10-27): never mandatory, nothing pre-selected, no
  // percentages. With gratuity_checkout ($5 $10 $20 / $40 $50 Other) every tap
  // asks valet-pass for a Stripe Checkout Session tied to this ticket by the
  // server. Otherwise one action that opens the current Payment Link (the same
  // link as the printed QR codes), where the guest picks the amount.
  function money(v) { return '$' + (Math.round(v * 100) % 100 ? Number(v).toFixed(2) : String(Math.round(v))); }
  function gratuityLinks(p, cls) {
    var gc = p.gratuity_checkout;
    if (gc && Array.isArray(gc.amounts) && gc.amounts.length) {
      return '<div class="grat-chips" role="group" aria-label="Choose a gratuity amount">' + gc.amounts.map(function (a) {
        return '<button class="chip" type="button" data-tip="' + Math.round(a * 100) + '">' + esc(money(a)) + '</button>';
      }).join('') + '<button class="chip" type="button" data-open="other">Other</button></div><p class="err grat-err" role="alert" hidden></p>';
    }
    return '<a class="btn ' + cls + '" href="' + esc(p.gratuity_url) + '" target="_blank" rel="noopener noreferrer" data-grat>Leave a gratuity</a>';
  }
  function hasGratuity(p) { return !!(p.gratuity_url || p.gratuity_checkout); }
  // After delivery: an elegant, more visible card (still optional, no prompt).
  function gratuityCard(p) {
    return '<section class="grat" aria-label="Gratuity"><p class="grat-t">Gratuity</p><p class="grat-copy">' + esc(GRATUITY_COPY) + '</p>' +
      gratuityLinks(p, 'grat-btn') + '<p class="fine">Secure payment by Stripe \u00b7 Matt Solutions &amp; Services.</p></section>';
  }
  // Privacy-safe count of gratuity taps: the token only (no amount); never delays the link.
  function gratuityClick() {
    try { fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: TOKEN, action: 'gratuity_click' }), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).catch(function () {}); }
    catch (e) { /* the payment link still opens */ }
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[data-grat]') : null;
    if (a) gratuityClick();
    var t = e.target && e.target.closest ? e.target.closest('button[data-tip]') : null;
    if (t) startCheckout(parseInt(t.getAttribute('data-tip'), 10), t);
  });
  // Same tab to Stripe Checkout; the return URL carries no token, so the pass
  // comes back from this tab's sessionStorage (see RETURN below).
  var tipBusy = false;
  async function startCheckout(cents, btn) {
    if (tipBusy || !pass) return;
    var host = (btn && btn.closest('.grat, .tip, .sheet')) || document, err = host.querySelector('.grat-err');
    var label = btn ? btn.textContent : '';
    tipBusy = true; if (err) err.hidden = true;
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = '\u2026'; }
    var r = null;
    try { r = await post({ t: TOKEN, action: 'gratuity_checkout', amount_cents: cents, ck: clientKey() }); } catch (e) { r = null; }
    var d = r && r.data;
    if (d && d.state === 'ok' && d.result === 'OK' && /^https:\/\/checkout\.stripe\.com\//.test(String(d.url || ''))) {
      try { sessionStorage.setItem('mav-pass-return', TOKEN); } catch (e) { /* the guest still has the link in the text */ }
      location.assign(d.url);
      return;   // tipBusy stays on: no second session while the page leaves
    }
    tipBusy = false;
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = label; }
    if (d && d.state === 'expired') return load();
    var gc = pass.gratuity_checkout || {};
    var msg = !r ? 'No connection. Nothing was charged; please try again.'
      : (r.status === 429 || (d && d.result === 'LIMITED')) ? 'Please wait a few minutes and try again.'
      : (d && d.result === 'INVALID') ? 'Please enter an amount from ' + money(gc.min || 1) + ' to ' + money(gc.max || 500) + '.'
      : 'Secure payment is not available right now. Nothing was charged.';
    if (err) {
      err.textContent = msg; err.hidden = false;
      if (pass.gratuity_url && d && d.result === 'UNAVAILABLE') {
        var a = document.createElement('a'); a.href = pass.gratuity_url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.setAttribute('data-grat', ''); a.className = 'grat-alt'; a.textContent = 'Use our secure payment page';
        err.appendChild(document.createTextNode(' ')); err.appendChild(a);
      }
    }
  }
  // "Other": any amount within the configured bounds, cents at most.
  function parseAmount(v, gc) {
    var m = /^\$?\s*(\d{1,4})(?:\.(\d{1,2}))?$/.exec(String(v || '').trim());
    if (!m) return null;
    var cents = parseInt(m[1], 10) * 100 + (m[2] ? parseInt((m[2] + '0').slice(0, 2), 10) : 0);
    return cents >= Math.round((gc.min || 1) * 100) && cents <= Math.round((gc.max || 500) * 100) ? cents : null;
  }

  function render() {
    var p = pass, done = p.status === 'DELIVERED';
    setHero(p);
    var html = '<main>';
    html += noticeBox(p);
    html += passCard(p);
    html += otherCars(p);
    if (p.lockbox && !done && p.status !== 'CUSTOMS_CONFIRMED') html += '<button class="btn primary green" type="button" data-open="lockbox">View after-hours pickup instructions</button>';
    // Gratuity (owner 2026-11-06): visible in every state, calm. Amounts only after delivery.
    if (hasGratuity(p) && !p.tip_thanks) {
      html += '<section class="tip" aria-label="Gratuity"><h2 class="tip-t">Gratuity <span>(optional)</span></h2><p class="tip-c">' + esc(GRATUITY_COPY) + '</p>' +
        (done ? gratuityLinks(p, 'tip-btn') : '<button class="btn tip-btn" type="button" data-open="gratuity">Leave a gratuity</button>') +
        '<p class="tip-fine">Secure payment by Stripe.</p></section>';
    }
    if (p.tip_thanks && hasGratuity(p)) html += '<div class="list"><button type="button" data-open="gratuity"><span>Gratuity</span><small>Optional</small></button></div>';
    if (p.chat_enabled && !PREVIEW) html += '<button class="btn primary" type="button" data-open="chat">Message our valet team</button>';   // preview: the floating chat only
    var wash = { REQUEST: 'Request', CONTACT: 'Ask our team', REQUESTED: 'Requested', PRICE_PENDING: 'Price coming', SCHEDULED: 'Scheduled', DONE: 'Done' }[p.car_wash];
    if (!done && wash && p.requests_enabled !== false && !p.day_trip) html += '<div class="list"><button type="button" data-open="wash"><span>Car wash</span><small>' + wash + '</small></button></div>';
    var c = p.contacts || {};
    var hrs = hoursText(p.valet_hours);
    html += '<section class="info">' +
      (hrs && !done ? '<p class="info-h">' + esc(hrs) + '</p><p class="fine">Landing after hours? Text us before you land, or your car may not be ready.</p>' : '') +
      '<p class="contact-line">Questions about your car? <a href="' + esc(tel(contactValet(p))) + '" aria-label="Call the valet team ' + esc(contactValet(p)) + '">Call ' + esc(contactValet(p)) + '</a></p></section>';
    // Owner 2026-12-10: footer in two clear blocks — who parks the car (Farber, crest without the ring)
    // and who handles flights (Makers Air, white logo). Owner 2026-12-08 sentence kept word for word.
    // Owner 2026-12-10: Makers Air (flights, reservations, address) first; Farber (crest, no ring) signs below.
    html += '<footer>' +
      '<div class="fp-mk"><p class="fp-k">For flights and reservations</p>' +
      '<img class="fp-makers" src="/assets/makers-air-logo-white.png" alt="Makers Air" width="600" height="68" loading="lazy" decoding="async">' +
      (c.reservations_phone ? '<p class="fp-l"><a href="' + esc(tel(c.reservations_phone)) + '" aria-label="Call Makers Air ' + esc(c.reservations_phone) + '">Call ' + esc(c.reservations_phone) + '</a></p>' : '') +
      // The Makers Air address, one tap to the phone's maps (Apple Maps on iPhone/iPad).
      '<p class="fp-addr">Hangar 19 \u00b7 <a class="fp-map" href="' + esc(mapsUrl(MAKERS_ADDR)) + '" target="_blank" rel="noopener">' + esc(MAKERS_ADDR) + '</a></p></div>' +
      '<div class="fp-op"><img class="fp-crest" src="/assets/farber-parking-crest-white.webp" alt="Farber Parking" width="320" height="259" loading="lazy" decoding="async">' +
      '<p class="fp-n">Farber Parking is the valet company at Makers Air. We do not handle flights or reservations.</p>' +
      '<p class="fp-l">Office <a href="tel:+15617740494">(561) 774-0494</a></p><p class="fp-l fp-web"><a href="https://www.farberparking.com" rel="noopener">www.farberparking.com</a></p></div>' +
      '<p class="foot-links"><button class="flink" type="button" data-open="info">Valet information</button>' +
      (p.terms_published && VALET_TERMS_URL ? '<a href="' + esc(VALET_TERMS_URL) + '">Valet Terms</a>' : '') +
      '<a href="sms.html">SMS program</a><a href="privacy.html">Privacy</a></p></footer></main>';
    app.innerHTML = html;
    drawTicketQr();
    chatFab(p, done);
    if (RETURN) {   // once, on the first pass after coming back from Stripe
      var note = document.createElement('p'); note.className = RETURN === 'thanks' ? 'okbox return-note' : 'review return-note'; note.setAttribute('role', 'status');
      note.textContent = RETURN === 'thanks' ? 'Thank you for your gratuity.' : 'No gratuity was charged.';
      var m0 = app.querySelector('main'); if (m0) m0.insertBefore(note, m0.firstChild); RETURN = null;
    }
    var lb = app.querySelector('[data-landed]'); if (lb) lb.addEventListener('click', sendLanded);
    Array.prototype.forEach.call(app.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () { openSheet(b.getAttribute('data-open')); });
    });
    var how = document.getElementById('howBtn'), list = document.getElementById('howSteps');
    if (how && list) how.addEventListener('click', function () {
      var open = list.hidden; list.hidden = !open; how.setAttribute('aria-expanded', String(open));
      how.textContent = open ? 'Hide directions' : 'How to get there';
    });
  }

  // Floating chat button (owner preview): lives outside #app, so the 30 s refresh never re-creates it.
  function chatFab(p, done) {
    var fab = document.getElementById('chatFab'), show = PREVIEW && p.chat_enabled && !done;
    if (!show) { if (fab) fab.remove(); return; }
    if (fab) return fitFab();
    fab = document.createElement('button'); fab.type = 'button'; fab.id = 'chatFab'; fab.className = 'chat-fab';
    fab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg><span>Chat with valet</span>';
    fab.setAttribute('aria-label', 'Chat with valet');
    fab.addEventListener('click', function () { openSheet('chat'); });
    document.body.appendChild(fab);
    fitFab();
  }
  // Critic 12/09: with large text (200%) the wide button covered the car name. When it would take more
  // than ~60% of the screen width, it becomes a round icon button (same label for VoiceOver).
  function fitFab() {
    var fab = document.getElementById('chatFab'); if (!fab) return;
    // Re-check 3/4: on the return day the label covered "Return / <date>" on the first screen (SE, 15, Pro Max);
    // on every phone it is the icon while the page is at the top, and the label comes back after 120 px of scroll.
    var shortTop = window.scrollY < 120 && pass && (canLand(pass) || (h19ReturnDay(pass) && pass.status !== 'DELIVERED' && pass.status !== 'CUSTOMS_CONFIRMED'));
    fab.classList.remove('compact');
    // Re-check 2: at 375 pt the normal button is 51% wide, so the line is 62% (200% text is ~100%).
    if (shortTop || fab.offsetWidth > window.innerWidth * 0.62) fab.classList.add('compact');
  }
  window.addEventListener('resize', fitFab);
  var fabRaf = 0;
  window.addEventListener('scroll', function () { if (!fabRaf) fabRaf = requestAnimationFrame(function () { fabRaf = 0; fitFab(); }); }, { passive: true });
  var QUICK = ['I landed', 'Running late', 'Where is my car?'];

  // ── Sheets ──
  function openSheet(kind) {
    lastFocus = document.activeElement;
    form = kind === 'setreturn' ? { kind: 'return', step: 2, reason: 'NEW_DATE_TIME', set: true, ck: clientKey() } : { kind: kind, step: 1, ck: clientKey() };
    drawSheet();
    if (kind === 'chat') { loadChat(); chatTimer = setInterval(function () { if (!document.hidden) loadChat(); }, 15000); }  // ~40 calls/10 min, well under the server brake
    sheetBg.hidden = false;
    setInert(true);
    document.documentElement.classList.add('sheet-open');   // the page behind does not scroll
    fitSheet();
    var f = sheet.querySelector('button, input, a'); if (f) f.focus();
  }
  // Critic 12/09: aria-modal alone did not keep Tab / Voice Control inside the sheet.
  function setInert(on) {
    ['app', 'hero', 'chatFab'].forEach(function (id) { var el = document.getElementById(id); if (el) { if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert'); } });
  }
  function closeSheet() {
    if (chatTimer) { clearInterval(chatTimer); chatTimer = null; }
    document.documentElement.classList.remove('sheet-open');
    sheetBg.style.top = ''; sheetBg.style.height = '';
    setInert(false);
    sheetBg.hidden = true; sheet.innerHTML = ''; sheet.classList.remove('is-chat'); if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  // Owner 2026-11-18 ("o chat no iPhone não fecha"): position:fixed and vh follow the LAYOUT viewport, so
  // with Safari's bars or the keyboard up the top of the sheet (the ✕) and the dimmed backdrop were off screen.
  // Fit the sheet to what is really visible, and keep the focused message box in view.
  function fitSheet() {
    var vv = window.visualViewport;
    if (!vv || sheetBg.hidden) return;
    sheetBg.style.top = Math.max(0, vv.offsetTop) + 'px';
    sheetBg.style.height = vv.height + 'px';
    var a = document.activeElement;
    if (a && a !== sheet && sheet.contains(a)) {
      var sr = sheet.getBoundingClientRect(), ar = a.getBoundingClientRect();
      if (ar.bottom > sr.bottom) sheet.scrollTop += ar.bottom - sr.bottom + 12;
    }
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitSheet);
    window.visualViewport.addEventListener('scroll', fitSheet);
  }
  sheetBg.addEventListener('click', function (e) { if (e.target === sheetBg) closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !sheetBg.hidden) closeSheet(); });

  var REASONS = [
    ['NEW_DATE_TIME', 'New date or time'],
    ['FLIGHT_CHANGED', 'My flight changed'],
    ['OTHER_CARRIER', 'Returning with another airline or company'],
    ['AFTER_HOURS', 'Arriving after valet hours'],
  ];
  function head(title) { return '<div class="head"><h2 id="sheetTitle">' + esc(title) + '</h2><button class="x" type="button" data-close aria-label="Close">✕</button></div>'; }

  function drawSheet() {
    var p = pass, h = '';
    sheet.classList.toggle('is-chat', form.kind === 'chat');
    if (form.kind === 'return') {
      h = head(form.set ? 'Set your return' : 'Change return');
      if (form.step === 1) {
        h += '<p class="muted">Now on file: ' + esc((fmtDate(p.return_date) || 'not set') + (fmtTime(p.return_time) ? ' · ' + fmtTime(p.return_time) : '')) + '. What changed?</p>';
        REASONS.forEach(function (r) { h += '<button class="choice" type="button" data-reason="' + r[0] + '">' + esc(r[1]) + '</button>'; });
      } else if (form.step === 2) {
        h += '<div class="two"><label class="f">' + (form.set ? 'Return date' : 'New date') + '<input type="date" id="fDate" min="' + todayIso() + '" value="' + esc(form.date || '') + '" required></label>' +
          '<label class="f">Landing time <span class="muted">(optional)</span><input type="time" id="fTime" value="' + esc(form.time || '') + '"></label></div>';
        if (form.reason === 'OTHER_CARRIER' || form.set) h += '<label class="f">' + (form.set ? 'Flying back with <span class="muted">(airline or company, optional)</span>' : 'Airline or company') + '<input type="text" id="fCarrier" maxlength="40" autocomplete="off" value="' + esc(form.carrier || '') + '"></label>';
        // Set your return (critic 12/09): the reasons screen is skipped, so the two facts it carried live here.
        if (form.set) h += '<label class="f-check"><input type="checkbox" id="fAfter"' + (form.after ? ' checked' : '') + '> Arriving after valet hours</label>';
        h += '<label class="f">Note <span class="muted">(optional)</span><textarea id="fNote" maxlength="280">' + esc(form.note || '') + '</textarea></label>' +
          (form.err ? '<p class="err" role="alert">' + esc(form.err) + '</p>' : '') +
          '<div class="actions"><button class="btn quiet" type="button" ' + (form.set ? 'data-close>Cancel' : 'data-back>Back') + '</button><button class="btn primary" type="button" data-review>Review</button></div>';
      } else if (form.step === 3) {
        var reasonText = (REASONS.filter(function (r) { return r[0] === form.reason; })[0] || [])[1] || '';
        h += '<div class="review"><strong>Please review</strong><br>' + (form.set ? '' : esc(reasonText) + '<br>') + (form.set ? 'Your return: ' : 'New return: ') + esc(fmtIsoDate(form.date)) + (form.time ? ' · ' + esc(fmtTime(form.time)) : '') +
          (form.carrier ? '<br>With: ' + esc(form.carrier) : '') + (form.set && form.after ? '<br>Arriving after valet hours' : '') + (form.note ? '<br>Note: ' + esc(form.note) : '') + '</div>' +
          '<p class="muted">This only updates your car pickup with our valet team. It does not change your flight or reservation' +
          (p.contacts && p.contacts.reservations_phone ? ' (Makers Air reservations: ' + esc(p.contacts.reservations_phone) + ')' : '') + '. Our valet team will confirm.</p>' +
          (form.err ? '<p class="err" role="alert">' + esc(form.err) + '</p>' : '') +
          '<div class="actions"><button class="btn quiet" type="button" data-edit>Edit</button><button class="btn primary" type="button" data-send' + (form.busy ? ' disabled' : '') + '>' + (form.busy ? 'Sending…' : 'Send request') + '</button></div>';
      } else {
        h += '<div class="okbox"><strong>Request sent</strong><br>Our valet team has your update and will confirm shortly.' + (form.set ? '' : ' Your current return stays on file until then.') + '</div>' +
          '<button class="btn primary" type="button" data-close>Done</button>';
      }
    } else if (form.kind === 'photo') {
      h = head('Your car') + (photoUrl ? '<img class="photo-full" src="' + photoUrl + '" alt="Your ' + (p.vehicle ? esc(niceVehicle(p.vehicle)) : 'car') + ', parked by our valet team" width="1200" height="672">' : '') +
        '<p class="muted">Photo taken by our valet team when your car was parked.</p>' +
        '<button class="btn primary" type="button" data-close>Done</button>';
    } else if (form.kind === 'wash') {
      h = head('Car wash');
      var lead = p.car_wash_lead_hours || 48;
      if (form.step === 9) {
        h += '<div class="okbox"><strong>Request sent</strong><br>Our team will confirm the price and availability by text. Nothing is charged now.</div><button class="btn primary" type="button" data-close>Done</button>';
      } else if (p.car_wash === 'REQUEST') {
        h += '<p class="p0">Washed and ready before you return?</p><div class="okbox">Car wash requests made at least ' + lead + ' hours before your return can be scheduled, subject to confirmation.</div>' +
          '<p class="muted">Our team confirms the price and availability before washing. Nothing is charged now.</p>' +
          (form.err ? '<p class="err" role="alert">' + esc(form.err) + '</p>' : '') +
          '<button class="btn primary" type="button" data-wash' + (form.busy ? ' disabled' : '') + '>' + (form.busy ? 'Sending…' : 'Request car wash') + '</button>';
      } else if (p.car_wash === 'CONTACT') {
        h += '<div class="warnbox">Your return is less than ' + lead + ' hours away. Please contact our valet team to check availability.</div>' +
          '<a class="btn primary" href="' + esc(tel(contactValet(p))) + '">Call valet ' + esc(contactValet(p)) + '</a>';
      } else {
        var t = { REQUESTED: 'Request received. Our team will confirm the price and availability by text.', PRICE_PENDING: 'Our team will text you the price shortly.',
          SCHEDULED: 'Your car wash is scheduled before your return.', DONE: 'Your car has been washed.' }[p.car_wash] || '';
        h += '<div class="okbox">' + esc(t) + '</div><button class="btn primary" type="button" data-close>Done</button>';
      }
    } else if (form.kind === 'gratuity') {
      var chips = !!p.gratuity_checkout;
      // Re-check 3: the card already says GRATUITY_COPY; the sheet only says what to do next.
      h = head('Gratuity') + '<p class="p0">' + (chips ? 'Choose an amount. Always optional.' : 'You choose the amount on the next page. Always optional.') + '</p>' +
        (chips ? gratuityLinks(p, '')
               : '<a class="btn primary" href="' + esc(p.gratuity_url) + '" target="_blank" rel="noopener noreferrer" data-grat>Continue to secure payment</a>') +
        '<p class="muted">Secure payment by Stripe · Matt Solutions &amp; Services.</p>';
    } else if (form.kind === 'other') {
      var gco = p.gratuity_checkout || {};
      h = head('Other amount') + '<p class="p0">Enter any amount from ' + esc(money(gco.min || 1)) + ' to ' + esc(money(gco.max || 500)) + '.</p>' +
        '<label class="f">Amount (USD)<input type="text" id="tipAmt" inputmode="decimal" autocomplete="off" maxlength="8" placeholder="0.00" value="' + esc(form.amt || '') + '"></label>' +
        '<p class="err grat-err" role="alert"' + (form.err ? '' : ' hidden') + '>' + esc(form.err || '') + '</p>' +
        '<button class="btn primary" type="button" data-tipother>Continue to secure payment</button>' +
        '<p class="muted">Secure payment by Stripe · Matt Solutions &amp; Services. Always optional.</p>';
    } else if (form.kind === 'info') {
      // Facts only, from the existing settings (decision 10). No legal terms here.
      var ci = p.contacts || {}, hi = hoursText(p.valet_hours);
      h = head('Valet information') + '<p class="p0">Our valet service is complimentary. Farber Parking is the valet company at Makers Air: we do not handle flights or reservations.</p>' +
        (hi ? '<div class="info-row"><p class="k">Valet hours</p><p class="info-v">' + esc(hi) + '</p></div>' : '') +
        '<div class="info-row"><p class="k">Where</p><p class="info-v">Makers Air, Hangar 19, Fort Lauderdale</p></div>' +
        '<div class="info-row"><p class="k">Contact</p><p class="info-v"><a href="' + esc(tel(contactValet(p))) + '">Call valet ' + esc(contactValet(p)) + '</a></p>' +
          (ci.text_phone ? '<p class="info-v"><a href="' + esc(sms(ci.text_phone)) + '">Text ' + esc(ci.text_phone) + '</a></p>' : '') +
          (ci.reservations_phone ? '<p class="info-v"><a href="' + esc(tel(ci.reservations_phone)) + '">Makers Air reservations ' + esc(ci.reservations_phone) + '</a></p>' : '') + '</div>' +
        '<div class="info-row"><p class="k">Operated by</p><p class="info-v">Farber Parking \u00b7 <a href="tel:+15617740494">(561) 774-0494</a></p></div>' +
        '<button class="btn quiet" type="button" data-close>Close</button>';
    } else if (form.kind === 'chat') {
      // Owner 2026-11-19: "um chat bem real tipo text message, bem profissional" — a messages-app layout.
      var canSend = !!(form.draft && form.draft.trim()) && !form.busy;
      h = '<div class="ch-head"><div class="ch-av" aria-hidden="true">AV</div><div class="ch-who"><h2 id="sheetTitle">AirValet by Farber Parking</h2><p>Valet team \u00b7 Fort Lauderdale</p></div>' +
          '<button class="x" type="button" data-close aria-label="Close">\u2715</button></div>' +
        '<div class="ch-list" id="chatList" aria-live="polite">' + chatHtml() + '</div>' +
        (form.err ? '<p class="ch-err" role="alert">' + esc(form.err) + '</p>' : '') +
        (PREVIEW ? '<div class="ch-quick">' + QUICK.map(function (q) { return '<button type="button" data-quick="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div>' : '') +
        '<div class="ch-bar"><label class="sr" for="chatText">Message</label><textarea id="chatText" rows="1" maxlength="600" placeholder="Text message" enterkeyhint="send">' + esc(form.draft || '') + '</textarea>' +
        '<button class="ch-send" type="button" data-chatsend aria-label="' + (form.busy ? 'Sending' : 'Send') + '"' + (canSend ? '' : ' disabled') + '>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></div>';
    } else if (form.kind === 'lockbox') {
      var lb = p.lockbox || {};
      // Owner 2026-11-28: a guest coming back with another airline / by car never goes "back to the pilots".
      var lbOther = p.pickup === 'OTHER';
      h = head('After-hours pickup') + (lbOther
        ? '<ol class="steps"><li>Text us when you are on your way</li><li>Come to Makers Air, Hangar 19<br><span class="muted">2331 NW 55th Court, Fort Lauderdale</span></li><li class="last">If our team has left for the day, open the lockbox with your code</li></ol>'
        : '<ol class="steps"><li>After Customs, go back to your pilots</li><li>Walk to Hangar 19</li><li class="last">Open the lockbox with your code</li></ol>') +
        (lb.code ? '<div class="lb-code"><small>Lockbox code</small><span class="code">' + esc(lb.code) + '</span></div>'
                 : '<div class="review">Your lockbox code appears here on your return day' + (lb.reveal_on ? ' (' + esc(fmtIsoDate(lb.reveal_on)) + ')' : '') + '.</div>') +
        '<p class="muted">' + (lbOther ? 'Our team is here until the last Makers Air flight, around 6:10 PM. ' : '') + 'Questions? Call ' + esc(contactValet(p)) + '.</p>';
    }
    sheet.innerHTML = h;
    wire();
  }

  function wire() {
    function on(sel, fn) { Array.prototype.forEach.call(sheet.querySelectorAll(sel), function (el) { el.addEventListener('click', fn); }); }
    on('[data-close]', closeSheet);
    on('[data-reason]', function (e) { form.reason = e.currentTarget.getAttribute('data-reason'); form.step = 2; form.err = null; drawSheet(); });
    on('[data-back]', function () { keep(); form.step = 1; form.err = null; drawSheet(); });
    on('[data-edit]', function () { form.step = 2; form.err = null; drawSheet(); });
    on('[data-review]', function () {
      keep();
      if (!form.date || form.date < todayIso()) { form.err = 'Please choose your new return date.'; return drawSheet(); }
      if (form.reason === 'OTHER_CARRIER' && (!form.carrier || form.carrier.trim().length < 2)) { form.err = 'Please enter the airline or company.'; return drawSheet(); }
      form.err = null; form.step = 3; drawSheet();
    });
    on('[data-send]', function () { sendRequest({ kind: 'RETURN_CHANGE', reason: form.reason, date: form.date, time: form.time || null, carrier: form.reason === 'OTHER_CARRIER' ? form.carrier : null, note: sendNote() }, 4); });
    function sendNote() {
      var n = (form.note || '').trim();
      if (form.set && form.after && form.reason !== 'AFTER_HOURS') n = ('Arriving after valet hours. ' + n).trim();
      return n ? n.slice(0, 280) : null;
    }
    on('[data-wash]', function () { sendRequest({ kind: 'CAR_WASH' }, 9); });
    on('[data-chatsend]', sendChat);
    on('[data-quick]', function (e) { var t = document.getElementById('chatText'); if (!t) return; var q = e.currentTarget.getAttribute('data-quick'); t.value = q; form.draft = t.value; t.dispatchEvent(new Event('input')); if (q === 'I landed') return sendChat(); t.focus(); }); // input → Send button enabled (critic 12/09)
    // Other amount lives in a sheet: the 30 s refresh never wipes what the guest types.
    on('[data-tipother]', function (e) {
      var inp = document.getElementById('tipAmt'), gc = (pass && pass.gratuity_checkout) || {};
      form.amt = inp ? inp.value : ''; var cents = parseAmount(form.amt, gc);
      if (cents === null) { form.err = 'Please enter an amount from ' + money(gc.min || 1) + ' to ' + money(gc.max || 500) + '.'; drawSheet(); var i2 = document.getElementById('tipAmt'); if (i2) i2.focus(); return; }
      form.err = null; startCheckout(cents, e.currentTarget);
    });
    on('.sheet [data-open="other"]', function () { form = { kind: 'other', step: 1, ck: clientKey() }; drawSheet(); var i = document.getElementById('tipAmt'); if (i) i.focus(); });
    var ta = document.getElementById('chatText');
    if (ta) {
      var grow = function () { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; };
      var sb = sheet.querySelector('.ch-send');
      ta.addEventListener('input', function () { form.draft = ta.value; grow(); if (sb) sb.disabled = !ta.value.trim() || form.busy; });
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (ta.value.trim()) sendChat(); } });
      grow();
    }
    var cl = document.getElementById('chatList'); if (cl) cl.scrollTop = cl.scrollHeight;
  }
  function keep() {
    var d = document.getElementById('fDate'), t = document.getElementById('fTime'), c = document.getElementById('fCarrier'), n = document.getElementById('fNote');
    if (d) form.date = d.value; if (t) form.time = t.value; if (c) form.carrier = c.value; if (n) form.note = n.value;
    var a = document.getElementById('fAfter'); if (a) form.after = a.checked;
    // Set your return: the reason follows what the guest filled in. The server keeps the carrier only with
    // OTHER_CARRIER, so with both the airline wins and "after valet hours" rides in the note.
    if (form.set) form.reason = (form.carrier && form.carrier.trim()) ? 'OTHER_CARRIER' : form.after ? 'AFTER_HOURS' : 'NEW_DATE_TIME';
  }

  // ── Valet chat (no SMS for the passenger's messages) ──
  var chatMsgs = [], chatTimer = null;
  function chatHtml() {
    var intro = '<p class="ch-intro">Messages with the AirValet team (Farber Parking). Our replies also arrive by text message.</p>';
    if (!chatMsgs.length) return intro + '<p class="ch-intro">Send us a message about your car or your return. We usually reply quickly during valet hours.</p>';
    var now = new Date(), out = intro, prevT = 0, prevFrom = '', lastMe = -1;
    chatMsgs.forEach(function (m, i) { if (m.from === 'guest') lastMe = i; });
    chatMsgs.forEach(function (m, i) {
      var t = new Date(m.at), ok = !isNaN(t), ms = ok ? t.getTime() : 0;
      if (ok && (!prevT || ms - prevT > 15 * 60000)) {
        var day = t.toDateString() === now.toDateString() ? 'Today' : t.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        out += '<p class="ch-day">' + esc(day + ' ' + t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) + '</p>';
        prevFrom = '';
      }
      var me = m.from === 'guest', next = chatMsgs[i + 1];
      var tail = !next || (next.from === 'guest') !== me || (new Date(next.at).getTime() - ms > 15 * 60000);
      out += '<div class="bub ' + (me ? 'me' : 'them') + (tail ? ' tail' : '') + (prevFrom && prevFrom !== m.from ? ' turn' : '') + '">' + esc(me ? m.body : noName(m.body)) + '</div>';
      if (i === lastMe && i === chatMsgs.length - 1) out += '<p class="ch-status">Sent</p>';
      prevT = ms || prevT; prevFrom = m.from;
    });
    if (form.busy) out += '<p class="ch-status">Sending\u2026</p>';
    return out;
  }
  // Re-check 3 (owner rule 12/08: never the guest's name): older team replies said "Hi John," /
  // "Welcome back John!" / "Thank you John!". On screen the name after a greeting is dropped
  // ("Hi, …", "Welcome back!"), and so is the first name the API may still send (until 20261176).
  var GREET_NAME = /\b(Hi|Hello|Hey|Dear|Welcome back|Welcome|Thank you|Thanks|Bom dia|Boa tarde|Boa noite|Olá|Oi)(,?)\s+[A-ZÀ-Þ][a-zß-ÿ'’-]+(?:\s+[A-ZÀ-Þ][a-zß-ÿ'’-]+)?(?=\s*[,!.:?;]|\s*$)/g;
  function noName(body) {
    var t = String(body || '').replace(GREET_NAME, '$1');
    var fn = pass && pass.first_name ? String(pass.first_name).trim() : '';
    if (fn.length >= 2) t = t.replace(new RegExp('\\s*\\b' + fn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), '');
    return t.replace(/(^|:)\s*[,;]\s*/g, '$1 ').replace(/^\s+/, '');   // "John, your car…" → "your car…"
  }
  async function loadChat() {
    try {
      var r = await post({ t: TOKEN, action: 'messages' });
      if (r.data && r.data.state === 'expired') { closeSheet(); return load(); }
      if (r.data && r.data.state === 'ok') {
        var changed = JSON.stringify(r.data.messages) !== JSON.stringify(chatMsgs);
        chatMsgs = r.data.messages || [];
        var cl = document.getElementById('chatList');
        if (cl && changed) { cl.innerHTML = chatHtml(); cl.scrollTop = cl.scrollHeight; }
      }
    } catch (e) { /* keep the thread on screen */ }
  }
  async function sendChat() {
    var ta = document.getElementById('chatText'); if (!ta || form.busy) return;
    var text = ta.value.trim(); if (!text) return;
    // Same key on retries of this exact text → stored once. Edited after a
    // failed try → new key, or the server would keep only the first text.
    if (form.ckText != null && form.ckText !== text) form.ck = clientKey();
    form.ckText = text;
    form.draft = ta.value; form.busy = true; form.err = null; drawSheet();
    try {
      var r = await post({ t: TOKEN, action: 'send', body: text, ck: form.ck });
      form.busy = false;
      var res = r.data && r.data.result;
      if (r.data && r.data.state === 'expired') { closeSheet(); return load(); }
      if (r.status === 429 || res === 'LIMITED') form.err = 'Too many messages. Please wait a little or call our valet team.';
      else if (res === 'OK') { form.draft = ''; form.ck = clientKey(); form.ckText = null; if (text === 'I landed' && pass && canLand(pass)) { markLanded(); render(); } await loadChat(); }
      else if (res === 'UNAVAILABLE') form.err = 'Chat is not available right now. Please call our valet team.';
      else form.err = 'Could not send. Please try again.';
    } catch (e) { form.busy = false; form.err = 'No connection. Your message was not sent yet; please try again.'; }
    drawSheet();
  }

  async function sendRequest(body, doneStep) {
    if (form.busy) return;
    form.busy = true; form.err = null; drawSheet();
    try {
      // Same client key on every retry of the SAME request → never two requests. A changed request
      // (the guest edited it after a lost answer) gets a new key, so staff see the new one (audit #10).
      var sig = JSON.stringify(body);
      if (form.ckBody != null && form.ckBody !== sig) form.ck = clientKey();
      form.ckBody = sig;
      var r = await post(Object.assign({ t: TOKEN, action: 'request', ck: form.ck }, body));
      form.busy = false;
      var res = r.data && r.data.result;
      if (r.status === 429) { form.err = 'Too many attempts. Please try again in a few minutes.'; return drawSheet(); }
      if (!r.data || r.data.state === 'error') { form.err = 'Could not send. Please try again.'; return drawSheet(); }
      if (r.data.state !== 'ok') { closeSheet(); return load(); }
      if (res === 'OK') { form.step = doneStep; drawSheet(); load(); return; }
      if (res === 'CONTACT_TEAM') { await load(); form.step = 1; return drawSheet(); }
      form.err = { INVALID: 'Please check the details and try again.', LIMITED: 'Too many requests today. Please call our valet team.',
        NOT_AVAILABLE: 'This is not available right now. Please contact our valet team.', NOT_IN_CUSTODY: 'This pass is read-only now.',
        UNAVAILABLE: 'Requests are not available right now. Please contact our valet team.' }[res] || 'Could not send. Please try again.';
      drawSheet();
    } catch (e) {
      form.busy = false; form.err = 'No connection. Your request was not sent yet; please try again.'; drawSheet();
    }
  }

  // A different link opened in the same tab: show that pass, never the previous one.
  window.addEventListener('hashchange', function () {
    TOKEN = tokenFromUrl(); pass = null; chatMsgs = []; lastOk = null;
    // Critic 12/09 (also on main): the previous car's photo stayed when the hash switched to another pass.
    if (photoUrl) { try { URL.revokeObjectURL(photoUrl); } catch (e) { /* ignore */ } }
    photoUrl = null; photoTried = false; photoFailed = false;
    if (!sheetBg.hidden) closeSheet();
    setHero(null);  // never keep the previous guest's name on screen
    app.innerHTML = '<div class="center"><p class="muted">Loading your valet pass…</p></div>';
    load();
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && pass && sheetBg.hidden && !tipBusy) load(); });
  // Audit 2026-11-06 (#12): back from Stripe with the browser's Back button, Safari restores this page from
  // its cache with the tapped amount still busy. Reset and refresh so the pass keeps updating.
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    tipBusy = false;
    Array.prototype.forEach.call(document.querySelectorAll('button[data-tip]'), function (b) { b.disabled = false; });
    lastSig = null;   // redraw the buttons even when the pass did not change
    if (pass) load();
  });
  // Latest data on every open/return to the page, and every 30 s while open.
  setInterval(function () { if (!document.hidden && pass && sheetBg.hidden && !tipBusy) load(); }, 30000);
  // Back from Stripe Checkout (?gratuity=thanks|cancel, no token in that URL):
  // this tab's pass comes back from sessionStorage, with a quiet note.
  var RETURN = (/[?&]gratuity=(thanks|cancel)(?:&|$)/.exec(location.search) || [])[1] || null;
  if (RETURN) {
    if (!TOKEN) { try { TOKEN = sessionStorage.getItem('mav-pass-return') || ''; } catch (e) { TOKEN = ''; } }
    try { history.replaceState(null, '', location.pathname + (TOKEN ? '#' + TOKEN : '')); } catch (e) { /* keep the URL */ }
  }
  if (RETURN && !TOKEN) {
    renderMessage(RETURN === 'thanks' ? 'Thank you' : 'No gratuity was charged', RETURN === 'thanks' ? 'Thank you for your gratuity. You can close this page.' : 'You can close this page.');
  } else load();
})();
