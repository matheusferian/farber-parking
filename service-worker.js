// AirValet app-shell service worker
// v29 (2026-09-06): refresh precached shell after Dashboard opacity hotfix.
// Scope: same-origin shell files only. Supabase/API requests are never intercepted.

// v30: commit 42207cd (NOT RETURNING indicator — Dashboard + TV Mode)
// changed index.html and styles.css content only. Same SHELL_FILES, no
// new same-origin file introduced.
// v31: commit 71525bb (fix stale PWA update detection — updateViaCache:
// 'none' + periodic reg.update() poll) changed index.html content only.
// Same SHELL_FILES, no new same-origin file introduced.
// v32 (2026-09-21): install() now fetches every SHELL_FILES entry with
// {cache:'reload'} instead of a bare cache.addAll(SHELL_FILES) — found
// this same day that a bare addAll() can silently precache a shell file
// straight from this browser's own still-fresh HTTP cache (GitHub Pages:
// Cache-Control max-age=600) instead of the network, so a deploy made
// within 10 minutes of a prior one could precache stale content despite
// a correct CACHE_VERSION bump. Same SHELL_FILES, no new same-origin file.
// v33: commit d642e54 (relabel NOT RETURNING -> OTHER BOAT, visual only —
// not_returning_with_makers_air and its business logic unchanged) changed
// index.html and styles.css content only. Same SHELL_FILES, no new
// same-origin file introduced.
// v34: commit 1177c70 (OTHER BOAT text badge -> icon-only fa-ship, plus
// new coverage in the Dashboard's Arrived/Leaving Today/Tomorrow/Sunday/
// Forgot section cards) changed index.html and styles.css content only.
// Same SHELL_FILES, no new same-origin file introduced.
// v35: Closing Report feature — WhatsApp-shareable end-of-day image
// (new sidebar tab, 5-screen pane, html2canvas PNG export, Stripe Tips
// KPI chip on Dashboard). Changed index.html, styles.css, service-worker.js.
// Same SHELL_FILES, no new same-origin file introduced.
// v36: sidebar UX fix — move Closing Report above legacy Daily Closing
// (renamed to Full Accounting). Navigation/label order only.
// v37: operational redesign — Valet Attendance (clock in/out), Closing
// Report v2 (VEHICLES 3-col with IN CUSTODY, auto VALETS from attendance,
// CASH CUSTODY radio, LEAVING TOMORROW, dual-image share).
// v38: DST-safe vsWallClockToISO (target-date offset, not current-date),
// Failure≠Zero error handling (Stripe tips, valets), LT incomplete-data
// block (REVIEW gate before generation).
// v39: fix Closing Report missing from authenticated nav — update
// TAB_VISIBILITY_BY_ROLE from 'closing' to 'closingreport'.
// v40: responsive UI polish (header/dashboard/KPI/FAB), TV Mode moved
// from header to sidebar, centralized avDevice detection helper,
// Device/Environment diagnostics in Debug pane.
// v41: End of Day → Closing Report shortcut in New Entry modal
// (navigation only, role-gated by TAB_VISIBILITY_BY_ROLE).

// v42: ONE LOGIN Phase 2C — "Continue with FarberOS" (new same-origin file
// sso-client.js added to SHELL_FILES; index.html + styles.css changed).
// v43: SSO revalidation watcher in sso-client.js (human SSO sessions only).
// v44: rollout Step 5 — FARBEROS_SSO_ROLLOUT_ENABLED = true (button + return + watcher on).
// v45: Logout signs out THIS device only (scope 'local'), never every device of the account.
// v46: Returning with / pickup model, Makers Customs exception, Needs Review
//      (index.html, utils.js, styles.css changed). Same SHELL_FILES.
// v89: Closing Report — more than 12 cars leaving tomorrow → one line each (time · name · hangar).
// v88: Guests premium UI (pass header, segmented sections, timelines, duplicate
//      comparison) + Edit guest / vehicle / visit sheets (index.html + styles.css).
//      Same SHELL_FILES. Needs 20261115.
// v87: Guests — staff guest profiles (search, visits, activity, tips & notes),
//      returning-guest hint at check-in, Guest Profile on the ticket
//      (index.html + styles.css changed). Same SHELL_FILES. Needs 20261114.
// v94: Fix — "Print flight tag" offer never closed (inline display beat [hidden]); auto-closes after 10 s,
//      one at a time, Print closes after the printer confirms (index.html). Same SHELL_FILES.
// v93: DAILY TIPS hidden by default + Show / Hide + cash counted at closing; Closing Report image
//      redesigned (1080 px, numbers on top) and shared as a JPEG photo (WhatsApp preview). Same SHELL_FILES.
// v90: In-person tips at check-in / delivery / later (several per ticket, $5 $10 $20 $50 Other)
//      + DAILY TIPS on the Dashboard (index.html + styles.css). Same SHELL_FILES. Needs 20261117.
// v86: Smart Tips — cash tips at Deliver go to the audited ledger, car card Tips,
//      manual delivery message, Closing Report cash reconciliation
//      (index.html + styles.css changed). Same SHELL_FILES. Needs 20261113.
// v47: AirValet SMS inbox + server-side texts (only when SMS_PROVIDER = 'twilio').
// v91: Key Copy + Flight Tag V2 — portrait tags (Epson page mode) sized for the key
//      sleeve, car wash + notes printed, flight tag offer after tail + time
//      (index.html + utils.js). Same SHELL_FILES. No migration.
// v92: Key Copy black bar = return date (hangar plain); Flight Tag black bar = tail + return time;
//      no print stamp on either tag (utils.js).
// v95: Valet Clock In — fixed name buttons (DIEGO F, MATHEUS F, MARCIO C, EDUARDO) fill Name in one tap
//      (index.html). Same SHELL_FILES. No migration.
// v96: Closing shares ONE photo (no separate Leaving Tomorrow photo); Leaving Tomorrow list in the
//      Closing gets the old photo's alerts (3+ cars same time, midday rush, no hangar, Customs, Ascend). index.html.
// v97: Day trip option at check-in (classic + new) and Day trip / hangar line on the valet pass.
// v98: Day trip key choice (team keeps key / guest has key) at check-in, list tag, pass line.
// v99: Day trip pass — after Customs, stay with your pilots and come back with them.
// v100: Day trip pass uses the standard Welcome Back wording (no walk).
// v101: Day trip pass shows the Welcome Back text once (one paragraph).
// v102: Day trip only — 'Key handed over' step on the pass; key choice on the car card.
// v103: Valet Pass v2 look (one logo, left-aligned ticket card, day trip Customs callout + key chip).
// v104: TV Mode — Day trip shows DAY TRIP (not TIME NOT SET) + KEY WITH GUEST badge.
// v105: Dashboard card — DAY TRIP + KEY WITH GUEST chips.
// v106: staff wording — KEY WITH PASSENGER (not guest).
// v107: classic check-in form disabled — new check-in only on every device.
// v108: Day trip pass — staff Ready no longer says A/C running / luggage.
// v109: Dashboard card — Ready button next to the passenger name.
// v110: Valet Pass v3 — one boarding pass with a perforated stub, plain copy, calm gratuity section (owner approved).
// v111: Dashboard Ready button removed (owner: confusing; the pass marks Ready automatically at Hangar 19 on the return day).
// v112: audit fixes — day trip after midnight, Change return, gratuity after cash tip, checkout error box, early Ready, staff copy.
// v113: Send from iPhone uses the valet pass text with a fresh link for enrolled tickets (audit A1).
// v114: corrected phone → consent on the new number + welcome with a new pass link (audit A2).
// v115: audit A6 (Closing before 4 AM = previous day), A7 (undo delivery offers to remove the cash tip), A8 (TV overdue list + key badge).
// v116: audit #9 (offline upload watchdog), #10 (edited return request = new key), #12 (pass resets after Back from Stripe).
// v117: audit #16 — integrity check on the html2canvas / jsPDF CDN scripts.
// v118: audit #25 quiet hours, #27 clock-in guard, #28-#30 tips, #31 ticket after midnight, #32 closing save check, #33 print escape, #34/#35/#38 pass.
// v119: pass — day trip back with Ascend / Customs: Customs wording, key with the passenger, no Hangar 19 steps.
// v120: car photo on the valet pass (upload on the car card) + Ascend/Customs day trip pass.
// v121: Customs delivery asks for a car photo for the pass; Inbox quick reply 'At Customs, key with you'.
// v122: TV alert for day trips 1 h before landing (send Welcome Back).
// v123: TV day trip alert clears once the Welcome Back was sent.
// v124: Welcome Back reminders repeat until sent; Inbox 'Welcome back…' counts; TV alert for every pending Welcome Back.
// v180: Jet Runway Café rides (New Entry tab, READY card on the Dashboard, TV bar, /r tip page).
// v181: Makers robot — same last name pairs show what Makers says (flights out/back, together?) + Same family button.
// v182: iPad kiosk view of the Dashboard (opt-in per device: Kiosk view button / ?kiosk=1; Classic view turns it off).
// v183: kiosk view — New check-in full screen in steps (Guest / Return / Texts); Jet Runway widget only while a ride is open, after tips.
// v184: TV departures — DELAYED while the plane is still at FXE after its time; destinations of the people on board (route = first stop only).
// v185: TV departures — first stop + islands as bag tags (1ST STOP SAQ › TYM 4 · GHC 2).
// v192: kiosk New check-in — name, phone and return date on the first screen (Guest → Texts).
// v193: kiosk view on iPhone — tabs (Today · Tomorrow · Arrived · Sunday · Late), one list at a time; Kiosk view button on iPhone too.
// v194: Text alerts — 'Send from iPhone' on a text blocked by the carrier (new valet pass link in Messages).
// v195: New check-in — car make picked from brand logo tiles (24 local logos assets/make-*.png, precached).
// v197: TV — a car not delivered but still at CUSTOMS shows 'PICK UP CAR AT CUSTOMS' every 3 min until moved to a hangar.
// v196: Inbox — smart quotes (’) typed on iPhone/iPad become plain ' so a normal message is not 'too long'.
// v198: TV — no PICK UP CAR AT CUSTOMS alert for a car that should wait at Customs (Ascend / Makers deliver-at-Customs).
// v199: TV — ARRIVAL ORDER alert (owner 11/19): which flight with our cars lands first, by live ETA, with its cars.
// v200: TV — ARRIVAL ORDER simplified: only tails + times (owner 11/19).
// v201: TV — WHO LANDS FIRST: only aircraft already flying back to FXE (live ETA), never the schedule.
// v202: Staff UI — stronger text contrast (titles, Lockbox, ~APPROX/ASCEND chips) + printer/time messages in English (owner 11/19 step 1).
// v203: Kiosk check-in — Next says what is missing (name / phone) and stays off until both are valid; Return moves name → phone → date (owner 11/19 step 2).
// v204: Delivery modal names the action (Deliver / Deliver at Customs / Leave in lockbox) and shows ticket + where the car is (owner 11/19 step 3).
// v205: New check-in — optional Front/Rear photos (kept 30 days on the device); the rear photo goes on the Valet Pass (owner 11/19 step 4).
// v206: Staff Dashboard/Kiosk — 'Leaving Today/Tomorrow' renamed 'Coming back today/tomorrow' (owner 11/19 step 5). TV and reports unchanged.
// v207: New check-in — 'Fill car from photos' (car AI = the FarberOS / Funky Buddha AI, Farber OpenAI account) (owner 11/19 step 6).
// v208: New check-in — picking a Makers name shows that guest's return from Makers; staff confirm it with the guest (owner 11/19 step 7).
// v209: Check-in photos — a front photo goes on the Valet Pass when there is no rear yet (owner 11/19, DIEGO FRANZ 1119-7).
// v210: Car AI also reads the plate; staff confirm with Looks right; Plate on the car card (owner 11/19).
// v211: New check-in — Cancel is a full-width button (owner 11/19).
// v212: Finish on the phone — today's cars without a rear photo blink at the top; Take photo there (owner 11/19).
// v213: Finish-on-phone strip starts with check-ins from 11/20 (owner 11/19).
// v214: Car photos kept on the server (30 days after the car leaves) and shown on the car card on every device (owner 11/19).
// v215: Delivery confirm shows the arrival photo (owner 11/19).
// v216: Check-in photo first — the car AI fills make/model/color/plate; staff only confirm or Change (owner 11/19).
// v217: iPad check-in sees the photo taken on the iPhone (car, color, plate come too) and Print Tags opens (owner 11/20).
// v218: Live sync iPad/iPhone — channel watchdog + rejoin on wake, ~0.6 s updates, open car card follows (owner 11/20).
// v245: Flight changed by the Makers robot → red bar on every device until the new flight tag prints (owner 11/29).
// v247: TV Departures TODAY — 2 bag tags stay on one line and shrink to fit (no cut tag on a smaller TV) (owner 12/01).
// v248: WhatsApp button on the car sheet when Notes contain WHATSAPP (owner 12/02).
// v249: TV Makers board LIVE — robot every 5 min (today + tomorrow), LIVE pulse, +/− PAX per flight, guest flight changes in the ticker (owner 12/05).
// v260 (main): iPad/iPhone refresh only the active cars (liveRefreshData), redraw only when something changed.
// v261 (main): Print pilot slips button in Makers flights (today/tomorrow, pick flights); slips carry the small AirValet logo.
// v261 (rebrand, rebased on main v261): new AirValet logo "Chave Alta" — icons, favicons, maskable, TV lockup, guest ticket header 'AIRVALET · BY FARBER PARKING' (owner 12/08).
// v262: full rebrand "AirValet by Farber Parking" — Preto Farber palette (app, TV, PDFs, pictures), status amber split from brand (owner 12/08).
// v263: rebrand round 2 — build ships every shell file, dark-only Return colours, icons instead of emoji, 44 pt targets, one filled button per card, safe areas (owner 12/08).
// v264: rebrand round 3 — icons work offline (Font Awesome kept in its own cache), ticket logo, safe areas, finish (owner 12/08).
// v265: contrast — Print N slips button dark green, TV page 4 overdue icon pulses softly (owner 12/08).
// v266: TV — plane bigger on the line, Departures twice per round, page time follows what is on screen, steady crisp ticker; iPhone solid status bar, header never overlaps (owner 12/08).
// v267: Sign Out moved to the side menu; app reopens on the page you were on (12 h); login screen takes a new version by itself (owner 12/08).
// v268: TV never shows an empty page — Departures skipped with no passenger flights; empty Operations column says why (owner 12/08).
// v269: html behind the status bar is Farber black (no white band on iPhone/iPad); version shown at the bottom of the side menu (owner 12/08).
// v270: AirValet v2 — app look (large titles, iPhone tab bar, iPad sidebar), Messages as chat, Reports (day/week/month), faster lists and save, "Farber Parking:" on replies, family on the ticket (owner 12/09).
// v271: iPhone tab bar sits low, just over the home line (owner 12/09 print).
// v272: iPad status bar black (no light band over the header) (owner 12/09 photo).
// v273: iPad — black fixed strip under the clock, no white haze over the top bar (owner 12/09 photo).
// v274: iPad top bar 16 pt taller so its buttons sit below the iPadOS gray fade (owner 12/09 screenshot).
// v275: iPad side menu starts below the iPadOS fade (owner 12/09 screenshot).
// v276: iPad — New check-in next to the page title (big, black), out of the top bar (owner 12/09).
// v277: every SMS starts with the Twilio-registered sender "Makers Air Valet:"; consent script = the registered one (owner 12/09).
// v278: every car without a rear photo listed (not 3), full names (owner 12/09).
// v279: no calls to server functions whose migration is not applied (no 404 in the console); no background calls offline; ?tv=1 opens TV.
// v280: Tesla key (card with us / phone key on Makers iPhone / guest kept it) at check-in and on the car card; prints in the notes (owner 12/09).
// v281: arrival reminders on iPhone/iPad — Mark Ready ~2 h before a Makers leg lands, Welcome Back ~15 min before (one tap, never automatic) (owner 12/09).
// v282: No date clears the return date (flight cancelled); Return tappable on every car card; 'Cancel all links'; pass-link texts follow SRV_ON.keep_links (owner 12/09).
// v283: SRV_ON.keep_links on (20261177 live) — pass-link texts say old links keep working.
// v284: arrival reminder 'Mark Ready' also moves the cars to HANGAR 19 (TV and lists follow) — owner 12/09.
// v285: Mac window 1280–1365 pt — the side menu is the ☰ drawer again (it covered the page and could not close).
// v286: Welcome Back previews show the exact server text (1 SMS), not the old long preview.
// v287: check-in — last visit's car is confirmed before printing; photo AI also catches a new model or color; tags printed with the old car ask a reprint (owner 12/10, Centner 1210-3).
// v288: Makers robot card — an 'Other airline' guest found on a Makers flight gets a one-tap 'Returning with Makers' (owner 12/10, Christian Egger).
// v289: arrival card Welcome Back — says why each car was not texted (no more "0 of 1 — check the others"), counts by the real result, logs the failure (owner 12/11, 1203-9).
var CACHE_VERSION = 'v289';
var CACHE_NAME = 'airvalet-shell-' + CACHE_VERSION;

var SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './utils.js',
  './logo.PNG',
  './assets/logo-icon.png',
  './manifest.webmanifest',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './favicon-32x32.png',
  './favicon-16x16.png',
  './favicon.ico',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
  './assets/airvalet-lockup-white.png',
  './assets/airvalet-ticket-lockup.png',
  './vendor/supabase.js',
  './offline-auth.js',
  './offline-db.js',
  './sso-client.js',
  './assets/make-ford.png',
  './assets/make-chevrolet.png',
  './assets/make-gmc.png',
  './assets/make-toyota.png',
  './assets/make-bmw.png',
  './assets/make-mercedes-benz.png',
  './assets/make-tesla.png',
  './assets/make-jeep.png',
  './assets/make-lexus.png',
  './assets/make-audi.png',
  './assets/make-honda.png',
  './assets/make-land-rover.png',
  './assets/make-cadillac.png',
  './assets/make-nissan.png',
  './assets/make-ram.png',
  './assets/make-kia.png',
  './assets/make-hyundai.png',
  './assets/make-lincoln.png',
  './assets/make-porsche.png',
  './assets/make-subaru.png',
  './assets/make-volvo.png',
  './assets/make-rolls-royce.png',
  './assets/make-bentley.png',
  './assets/make-ferrari.png'
];

// Icon font (owner 12/08, round 3): the app shows Font Awesome icons; without them some buttons
// are blank offline. The two CDN files live in their OWN cache, kept across versions and filled
// without ever failing the install (a CDN hiccup must not block an app update).
var ICON_CACHE = 'airvalet-icons-fa-6.5.2';
var ICON_FILES = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/webfonts/fa-solid-900.woff2'
];
function cacheIconFiles(){
  return caches.open(ICON_CACHE).then(function(cache){
    return Promise.all(ICON_FILES.map(function(url){
      return cache.match(url).then(function(hit){
        if(hit) return;
        return fetch(url, {mode:'cors'}).then(function(r){ if(r && r.ok) return cache.put(url, r); }).catch(function(){});
      });
    }));
  }).catch(function(){});
}

self.addEventListener('install', function(event){
  event.waitUntil(cacheIconFiles());
  // cache.addAll(SHELL_FILES) alone does not reliably bypass this host's
  // own HTTP cache (GitHub Pages: Cache-Control max-age=600) — found
  // 2026-09-21: two deploys inside that 10-minute window let a NEWER
  // CACHE_VERSION's install() silently precache the PREVIOUS deploy's
  // still-HTTP-cached shell files instead of the true latest content.
  // Each fetch is forced to {cache:'reload'} so install() always hits
  // the network, never the browser's own disk cache. Promise.all keeps
  // the original cache.addAll() semantics — any single failed/non-2xx
  // fetch fails the entire install, same as before.
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache){
      return Promise.all(SHELL_FILES.map(function(url){
        return fetch(url, {cache:'reload'}).then(function(response){
          if(!response.ok) throw new Error('Precache fetch failed for ' + url + ': ' + response.status);
          return cache.put(url, response);
        });
      }));
    })
  );
});

self.addEventListener('activate', function(event){
  event.waitUntil(
    caches.keys().then(function(names){
      return Promise.all(names.map(function(name){
        if(name.indexOf('airvalet-shell-') === 0 && name !== CACHE_NAME){
          return caches.delete(name);
        }
      }));
    }).then(function(){
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function(event){
  if(event.request.method !== 'GET') return;

  var url = new URL(event.request.url);
  if(ICON_FILES.indexOf(event.request.url) !== -1){
    // Cache first: the icons must show with no internet (hangar Wi-Fi).
    event.respondWith(caches.open(ICON_CACHE).then(function(cache){
      return cache.match(event.request.url).then(function(hit){
        if(hit) return hit;
        return fetch(event.request.url, {mode:'cors'}).then(function(r){
          if(r && r.ok) cache.put(event.request.url, r.clone());
          return r;
        }).catch(function(){ return fetch(event.request); });
      });
    }));
    return;
  }
  if(url.origin !== self.location.origin) return;

  var scopePath = self.registration.scope;
  var requestedRelative = event.request.url.indexOf(scopePath) === 0
    ? event.request.url.slice(scopePath.length)
    : null;
  if(requestedRelative === null) return;

  var isShellRequest = SHELL_FILES.some(function(f){
    var normalized = f.replace(/^\.\//, '');
    return requestedRelative === normalized || (requestedRelative === '' && normalized === '');
  }) || event.request.url === scopePath;
  // The app opened with a query (e.g. /?checkin=v2, /?mode=tv) is the same
  // page: serve the cached shell offline too (audit: v2 did not open offline).
  var isAppNavigation = event.request.mode === 'navigate' && (url.pathname === new URL(scopePath).pathname || /\/index\.html$/.test(url.pathname));
  if(!isShellRequest && !isAppNavigation) return;

  event.respondWith(
    caches.match(isAppNavigation && !isShellRequest ? scopePath : event.request, {cacheName: CACHE_NAME}).then(function(cached){
      if(cached) return cached;
      return fetch(event.request).then(function(networkResponse){
        if(networkResponse && networkResponse.ok){
          var toCache = networkResponse.clone();
          caches.open(CACHE_NAME).then(function(cache){
            cache.put(event.request, toCache);
          });
        }
        return networkResponse;
      });
    })
  );
});

// Keep the existing explicit-update lifecycle: the page controls when a waiting
// worker activates by sending SKIP_WAITING after the attendant accepts reload.
self.addEventListener('message', function(event){
  if(event.data && event.data.type === 'SKIP_WAITING'){
    self.skipWaiting();
  }
});

// v48: Web Push for staff alerts (new guest message / passenger request).
// Only devices that an ADMIN approved for AirValet texting can subscribe,
// and only after the iPad/iPhone user allows notifications. The payload is
// already privacy-trimmed by the server (no name or text on the lock screen
// unless that device turned previews on). Tapping opens the Messages tab.
self.addEventListener('push', function(event){
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch(e) { d = {}; }
  var title = typeof d.title === 'string' ? d.title.slice(0, 60) : 'AirValet';
  var body = typeof d.body === 'string' ? d.body.slice(0, 200) : 'Open AirValet';
  event.waitUntil(self.registration.showNotification(title, {
    body: body,
    tag: typeof d.tag === 'string' ? d.tag : 'airvalet-alert',
    renotify: true,
    icon: './icon-192.png',
    badge: './icon-192.png',
    // Staff alerts (check-in / tip) open the app's home; guest messages and requests open Messages.
    data: { url: d.url === '/' ? './' : './#messages' }
  }));
});
// Tap on a notification: bring AirValet to the front on the right screen.
// Staff alerts (url './': check-in, tip, reminders) → Dashboard; guest
// messages / requests ('./#messages') → Messages. An already open window is
// told where to go (it switches tabs itself, nothing reloads, the login and
// anything being typed stay) and focused; if focus is refused or no window
// exists, the app is opened at that URL (a fresh start lands on Dashboard).
// The TV page (?mode=tv / #tv) never gets this.
self.addEventListener('notificationclick', function(event){
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || './#messages';
  var target = url.indexOf('#messages') >= 0 ? 'OPEN_MESSAGES' : 'OPEN_DASHBOARD';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
    var app = null;
    for (var i = 0; i < list.length; i++) {
      var u = list[i].url || '';
      if (/[?&]mode=tv(&|$)|#tv$/.test(u)) continue;
      if (!app || list[i].focused || list[i].visibilityState === 'visible') app = list[i];
    }
    if (!app) return self.clients.openWindow(url);
    try { app.postMessage({ type: target }); } catch (e) {}
    return ('focus' in app ? app.focus() : Promise.reject()).catch(function(){ return self.clients.openWindow(url); });
  }));
});
