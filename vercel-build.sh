#!/bin/sh
# Vercel serves only dist/. Allowlist of runtime files — internal docs,
# migrations, reports and scripts in this repo must never be published.
# A new runtime file must be added here (and to SHELL_FILES in service-worker.js).
set -eu

rm -rf dist
mkdir -p dist/assets dist/vendor

cp index.html styles.css utils.js offline-auth.js offline-db.js sso-client.js service-worker.js \
   manifest.webmanifest logo.PNG apple-touch-icon.png icon-192.png icon-512.png \
   favicon-32x32.png favicon-16x16.png favicon.ico icon-maskable-192.png icon-maskable-512.png dist/
cp assets/*.png dist/assets/
cp assets/*.webp dist/assets/
cp vendor/supabase.js dist/vendor/
cp vendor/qrcode-core-1.5.4.js dist/vendor/
# Car finder for car photos (owner 2026-12-08): MediaPipe + EfficientDet-Lite0, loaded only when a photo is taken.
# Versioned folder, served immutable (vercel.json). Not an app-shell file: not in SHELL_FILES.
mkdir -p dist/vendor/mediapipe-1.3.0/wasm
cp vendor/mediapipe-1.3.0/vision_bundle.mjs vendor/mediapipe-1.3.0/efficientdet_lite0_int8.tflite vendor/mediapipe-1.3.0/LICENSE dist/vendor/mediapipe-1.3.0/
cp vendor/mediapipe-1.3.0/wasm/vision_wasm_internal.js vendor/mediapipe-1.3.0/wasm/vision_wasm_internal.wasm dist/vendor/mediapipe-1.3.0/wasm/
# Public A2P compliance pages (SMS program, privacy, terms). Static only,
# not app-shell files: not in SHELL_FILES, never cached by the service worker.
cp sms.html privacy.html terms.html dist/
# Temporary Event Valet module (MAKERS AIR — HALLOWEEN VALET, 2026-10-24).
# Separate pages, not app-shell files: not in SHELL_FILES, never cached by the
# service worker. Remove this block (and events/) to retire the event.
mkdir -p dist/events/makers-halloween-2026
cp events/makers-halloween-2026/index.html events/makers-halloween-2026/t.html \
   events/makers-halloween-2026/sw.js events/makers-halloween-2026/manifest.webmanifest dist/events/makers-halloween-2026/
# Event Valet: FARBER PARKING — WATERMAKERS VALET (2026-11-11), same module, own pages.
mkdir -p dist/events/watermakers-veterans-2026
cp events/watermakers-veterans-2026/index.html events/watermakers-veterans-2026/t.html \
   events/watermakers-veterans-2026/staff.html events/watermakers-veterans-2026/admin.html \
   events/watermakers-veterans-2026/farber-parking-logo.jpg events/watermakers-veterans-2026/watermakers-logo-reverse.png \
   events/watermakers-veterans-2026/farber-parking-crest.png events/watermakers-veterans-2026/ad-film.mp4 events/watermakers-veterans-2026/ad-poster.jpg \
   events/watermakers-veterans-2026/sw.js events/watermakers-veterans-2026/manifest.webmanifest dist/events/watermakers-veterans-2026/
# Makers Air Valet passenger page (/a#<token>, see vercel.json rewrite).
# Static, not an app-shell file, not in SHELL_FILES.
cp pass.html pass.js pass.css dist/
# Jet Runway ride tip page (/r#<token>, 1-day link; owner 2026-11-11). Static, not an app-shell file.
cp r.html r.js r.css dist/
# Self-hosted Sora / Inter for the passenger page (no Google Fonts request).
# Versioned file names: a new font file = a new name, never overwrite.
mkdir -p dist/assets/fonts
cp assets/fonts/*.woff2 dist/assets/fonts/
# Intro films for the passenger page (versioned names: a change = new version, never overwrite).
mkdir -p dist/cine
cp cine/cinematic-v1.js cine/*.mp4 cine/*.jpg cine/*.png dist/cine/
