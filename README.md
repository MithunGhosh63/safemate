# SafeMate

A women-safety platform for Bangladesh. Press and hold one button, and the people you trust get your live location, can tell you "I'm coming", and the alert keeps spreading until someone answers.

This repository has the web app (a mobile-first PWA), the API, and the device API for **SafeMate Guard**, the ESP32 wearable built for the AIUB Microprocessor course project.

## What works today

**For her (web app, installable on the phone)**
- English by default, Bangla one tap away. Phone-number accounts.
- Up to 10 trusted contacts, in priority order. Each gets a personal invite link and can turn on notifications without making an account.
- Hold the SOS ring for 3 seconds to start an alert. GPS is attached and live location is shared every 15 seconds.
- Live alert screen: who has been told, who opened the link, who is coming. Hold to end it ("I'm safe" or "it was a mistake"), plus a button to call 999.
- Test alert: the first contacts get a notification clearly marked TEST, and it never spreads further.
- No internet? SOS opens "SMS Rima" buttons that open the phone's SMS app with her location filled in, and the alert goes out by itself when the connection is back. The app opens offline too.
- "Text them from your phone" during an alert, for people who haven't turned on notifications.
- Safety check on Home: what is missing for an alert to really reach someone (people who can't get alerts yet, location, notifications, PIN, install, a recent test), each with a button that fixes it.
- Safe trip: "I'm going home, 30 minutes". If she doesn't tap "I'm here" in time, she gets a reminder, and 5 minutes later the server alerts her people with her last location, even if her phone is off. "+15 min" and cancel; the alert PIN and duress PIN work here too. Up to 3 people can follow the trip live through a link (told by notification or SMS), and hear "arrived safely". Optional vehicle number and a photo of the number plate: followers see them during the trip, and if she misses her check-in they go into the alert.
- Safer ride (Home tile): the camera opens at once for the number plate, then CNG / rickshaw / bike / car / bus and one tap starts a safe trip that her first people follow live.
- Share location (Home tile): for 15 minutes to 8 hours, up to 3 people she picks see where she is on a map. Nobody is alerted; it just stops at its time, or when she taps "Stop sharing".
- Feed (bottom menu): anonymous stories of harassment, so women know they are not alone. Each post waits until an admin (`ADMIN_PHONES`) reads it; nobody, not even the admin, is shown who wrote it. One photo of the place (location data removed on the phone), reactions ("I'm with you", "Me too", "Brave"), comments that appear at once, and 3 reports hide a post or comment until an admin looks. No phone numbers allowed. History moved to Settings.
- I've arrived safely (Home): the first time she picks who to tell; after that one tap, with 3 seconds to undo, notifies them (people without notifications get an "SMS them" button).
- Shake to send SOS (Settings, per phone, off by default): hard shakes while SafeMate is open start the same 5-second countdown as the SOS shortcut.
- Safe places (Home tile): police stations, hospitals and pharmacies near her on a map and a list (OpenStreetMap), closest first, one tap to call or get directions, plus Google Maps search buttons.
- Sound recording (opt-in): during an alert her phone records 30-second clips and uploads each at once; her people can listen while the alert is on, she keeps them in History (download). Encrypted, 30 minutes at most, deleted after 30 days, never during a duress alert.
- Photos during an alert: one button opens the camera; each photo is shrunk on the phone and uploaded at once (encrypted). Her people see them while the alert is on; she keeps them in History for 30 days.
- Report for the police: any alert in History opens as a printable page (save as PDF) with the timeline, who was told and who came, places and photos, in Bangladesh time.
- Daily check-in (off until she turns it on): at the time and days she picks, her phone asks "Are you home safe?" with "I'm home" and "30 min later" buttons right on the notification. No answer in 30 minutes (a reminder 10 minutes before) alerts her people. "Not today" on Home skips a day. Never an alert about a question her phone didn't get.
- Fake call: her phone rings like a real incoming call (now, or in 10 s / 30 s / 1 min) with the caller name she chooses, so she has a reason to walk away.
- Helplines: 999, 109 (violence against women and children), 1098 and 16430, one tap to call, offline too. "What to do" guides (Bangla and English, offline, also at `/guides`): someone following her, online harassment, after a sexual assault, going to the police, violence at home.
- First-run setup after "Create account": add people, invite links, notifications, location and a test alert, one step per screen (all skippable).
- Shortcuts on the app icon (Android, long-press): SOS with a 5-second countdown to cancel, Siren, Fake call.
- Contacts confirm their number on their invite page; a wrong one warns her at once.
- Siren: a loud alarm with a red and white flashing screen, offline too. From the siren screen a hold sends an SOS as well.
- "Where are you?": when one of her people asks (at most once an hour), she gets a notification and a card on Home: share her location with that person for 15 minutes, or "not now". They are never told she said no.
- Optional alert PIN, plus a secret duress PIN: if someone forces her to stop the alert, the duress PIN makes her phone look normal while everyone is warned and her location keeps going (even after a reload). If the alert is ended with her password instead of the PIN, her people are asked to check on her.
- Recovery code: made once in Settings (with the password); if she forgets her password it sets a new one without any SMS.
- Monthly reminder: after 30 days without a test alert, one daytime notification asks her to send one.
- Login security: Settings lists every browser where she is signed in, with sign-out for each; every new sign-in sends her a notification.
- Quick exit (optional, per phone): an Exit button on every screen that replaces the app with Google in one tap.
- History: delete an alert (with her alert PIN or password). Settings → "Your data": download everything kept about her as one file.
- Admin page for the people who run SafeMate (`ADMIN_PHONES`): counts only, server health, last backup, and problems the app hit on phones (sent without personal data). A crashed screen still offers Reload, 999 and 109.
- Privacy policy and terms of use (English and Bangla) at `/privacy` and `/terms`; set `SUPPORT_EMAIL` to show a contact address.
- Settings: how many people to tell first, how long to wait before telling the next ones, language, name for SMS (English letters), alert PIN, password, and account deletion.
- With an SMS gateway: forgot password (code by SMS), phone confirmation, invites texted by SafeMate, and alert SMS to people who can't get notifications.
- Pair a SafeMate Guard device; full alert history with timeline.

**For her contacts (no app, no account)**
- The link opens a page with her name, live map, Google Maps link, call buttons, and "I'm coming" or "I can't come".
- "I can't come" moves the alert on to the next contact immediately.
- For a missed safe trip: "she didn't check in", when she should have arrived, her trip note and vehicle. For a missed daily check-in: what it means and "call her first".
- Photos she takes during the alert.
- A clear warning if she used her duress PIN (and no "call her" button, so her phone doesn't ring), and a warning when her battery is low.
- Police stations and hospitals near her last location (OpenStreetMap), with distance, directions and a call button, plus a Google Maps search around her.
- On their invite page: "Ask where she is", and her location on a map while she shares it.
- After "I'm coming" they can share where they are, so her alert screen shows how far away help is.

**Behind the scenes**
- Escalation engine: tier 1 is told at once. Every `escalateAfterSec` (default 2 minutes), if nobody is coming, the next contacts are told. Once everyone has been told, they get reminders.
- Real-time updates over Server-Sent Events, for her screen and for the contacts' pages.
- Web Push notifications.
- Device API signed with HMAC (replay-safe). The device sends SMS itself, so alerts still reach people without internet. A secret cancel on the Guard (tap, tap, hold) works like the duress PIN.
- Every phone number is stored encrypted; a stolen database or backup shows none of them.
- Nightly database backups, and a health check that fails if the database is down or alerts stop spreading.
- Location trails are deleted 30 days after an alert ends.

## Run it locally

You need Node 20+ and PostgreSQL 16.

```bash
# 1. Database (once)
createuser safemate --pwprompt          # password: safemate_dev
createdb -O safemate safemate
createdb -O safemate safemate_test      # for the tests

# 2. Config
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # paste as APP_SECRET
npx web-push generate-vapid-keys                                                  # paste as VAPID_*

# 3. Install and run
npm install
npm run dev            # API on :8080, web on :5173 (proxies /api)
```

Map tiles use OpenStreetMap by default. Before a real launch, set `MAP_TILE_URL` and `MAP_TILE_ATTRIBUTION` to a tile provider.

Open http://localhost:5173 on your computer, or open Chrome DevTools in phone mode.

### On a real phone, for free (from this computer)

GPS, notifications and "Add to Home Screen" need HTTPS. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) once (Windows: `winget install --id Cloudflare.cloudflared`, then open a new terminal), then:

```bash
npm run tunnel            # builds, starts the server and a free https link, prints the link
npm run tunnel -- --no-build   # same, without building again
```

Keep the window open. It gives the server the link by itself (no `.env` edit), starts the server again if it stops, and if the link stops answering (for example after the computer slept) it starts a new tunnel and prints the new link. A new link means links sent before (invites, trips, alerts) no longer open. For a link that never changes you need a domain or an always-on server. On a laptop, set Windows to never sleep while plugged in.

### With Docker

```bash
cp .env.example .env    # set APP_SECRET, VAPID keys, PUBLIC_URL
docker compose up -d --build
# → http://localhost:8080
```

For a real server with HTTPS, set `DOMAIN`, `PUBLIC_URL=https://<domain>`, `TRUST_PROXY=true` and `APP_PORT=127.0.0.1:8080` in `.env`, then:

```bash
docker compose --profile https up -d --build
```

Caddy gets the certificate automatically.

### Production build without Docker

```bash
npm run build                    # apps/web/dist + apps/api/dist
NODE_ENV=production WEB_DIST=apps/web/dist node --env-file=.env apps/api/dist/server.js
```

Migrations run on start.

## SMS gateway (optional)

Without one, SafeMate works fully, using push notifications, SMS from the Guard, and SMS from her own phone. A gateway adds four things:

- "Forgot password" with a code by SMS
- confirming her number
- texting invite links from SafeMate
- texting the alert to contacts who can't get notifications (alerts started in the app; the Guard texts people itself)

1. Open an account with a Bangladeshi SMS gateway. The code supports **sms.net.bd** (Alpha SMS) and **bulksmsbd.net**. Get an API key, and a sender ID if the gateway needs one.
2. In `.env`: `SMS_PROVIDER=smsnetbd` (or `bulksmsbd`), `SMS_API_KEY=…`, `SMS_SENDER_ID=…`.
3. `SMS_DAILY_LIMIT` caps how many SMS the server sends per day (default 300), so a bug or an attacker can't empty the balance.

Development uses `SMS_PROVIDER=log`: nothing is sent, and each SMS (with its code) is printed in the server log.

Safety rules:

- Codes are 6 digits, valid 10 minutes, with 5 tries.
- One new code per minute, at most 5 per hour.
- Only an HMAC of each code is stored.
- "Forgot password" gives the same answer whether or not the number has an account.
- The SMS log keeps no numbers and no texts.

## Changing APP_SECRET

APP_SECRET encrypts every phone number, device secret and sound clip, and signs every link. The server checks at start-up that it is the key the data was written with, and stops with a clear message if it isn't (so a typo can never mix data under two keys).

To change it (for example because it leaked):

1. Make a new one: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
2. In `.env`: move the current value to `APP_SECRET_OLD=`, put the new one in `APP_SECRET=`.
3. Restart the server. It moves all data to the new key in one transaction and logs `[keys] moved data to the new APP_SECRET`. Devices keep working; nobody has to re-enter numbers. Unused SMS codes are dropped (people ask for a new one).
4. Links sent before the change (invites, alert and trip links) still open while `APP_SECRET_OLD` is set. Remove it after a few days, or **at once if the old key leaked**, and restart.

Keep both keys in a password manager until the change is done, and a copy of the current one apart from the backups (PROBLEMS P31).

## Backups

On a laptop (`npm start`, `npm run tunnel`), the server itself saves the database once a day into `./backups` and keeps 14 days (`BACKUP_DIR`, `BACKUP_KEEP_DAYS`); after the laptop was off, the next one is made a minute after start. It needs PostgreSQL's `pg_dump`, which comes with PostgreSQL (on Windows it is found in `C:\Program Files\PostgreSQL\<version>\bin`; otherwise set `PG_BIN`). By hand:

```bash
npm run backup                 # one backup now
npm run backup -- --list       # what is there
npm run restore -- backups/safemate-YYYYMMDD-HHMMSS.dump --yes   # stop SafeMate first
```

Copy the `backups` folder somewhere else now and then (a USB stick, Google Drive): a backup on the same laptop doesn't survive a dead laptop.

With Docker Compose the `backup` service saves the database every 24 hours into `./backups` and keeps 14 days (`BACKUP_KEEP_DAYS`). Copy that folder off the server as well (for example with rclone to cloud storage).

Restore (stop the app first):

```bash
docker compose stop app
docker compose run --rm -v ./tools/restore.sh:/restore.sh:ro --entrypoint sh backup /restore.sh /backups/safemate-YYYYMMDD-HHMMSS.dump
docker compose start app
```

**Keep `APP_SECRET` in a password manager, separate from the backups.** Phone numbers in the database are encrypted with a key made from it: a backup restored with a different `APP_SECRET` has no phone numbers, and devices must be paired again.

Uptime: point a monitor such as UptimeRobot at `https://<your domain>/api/health`. It answers 503 when the database is down or alerts are not spreading on time.

## Tests

```bash
npm test                         # API tests (needs the safemate_test database)
npm run typecheck
# Browser test at Pixel 5 size, with the server running on :8080 and serving the built web app:
BASE_URL=http://localhost:8080 npx tsx --env-file=.env tools/e2e/run.mts
# Many runs in one day hit the dev SMS cap (300/day): start the server with SMS_DAILY_LIMIT=100000 for testing.
# The test brings its own stand-in for the nearby police / hospital lookup: start the server with
# OVERPASS_URL=http://127.0.0.1:8099/ to include that step (otherwise it is skipped).
```

## The SafeMate Guard device

Firmware for the ESP32 is in [`firmware/`](firmware/README.md) (Arduino IDE). Its logic tests run on any computer:

```bash
sh firmware/test/run.sh          # needs g++ and OpenSSL headers
```

## Test the device without hardware

The simulator signs requests exactly as the ESP32 must:

```bash
# Get the id and secret from the app: Device → Add a device
npm run sim -- --id <deviceId> --secret <secret> heartbeat
npm run sim -- --id <deviceId> --secret <secret> alert --trigger motion --resolve-after 120
```

It prints the SMS it would send. Open the `Live:` link on a phone and tap "I'm coming": the simulator shows the "help is coming" vibration.

## Layout

```
apps/api         Fastify + PostgreSQL API, alert engine, job worker, device API
apps/web         React PWA (Vite, Tailwind, TanStack Query, Leaflet)
packages/shared  Validation schemas, types, BD phone helpers (used by both)
firmware/        SafeMate Guard firmware (ESP32, Arduino) + logic tests
tools/device-sim ESP32 simulator
tools/e2e        Playwright end-to-end run
docs/            Architecture, device API, decisions, problem register
```

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the parts fit, the data model, and the alert lifecycle
- [firmware/README.md](firmware/README.md): build, wire, upload and test the SafeMate Guard
- [docs/DEVICE_API.md](docs/DEVICE_API.md): the device protocol (signing, endpoints, SMS format)
- [docs/DECISIONS.md](docs/DECISIONS.md): why things are built the way they are
- [docs/PROBLEMS.md](docs/PROBLEMS.md): the real-world problems, what solves each one, and what is still open
