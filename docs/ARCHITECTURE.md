# Architecture

```
 ┌──────────────┐  HTTPS + cookie   ┌────────────────────────────────────────┐
 │ Her phone    │ ───────────────►  │  SafeMate server (Node 22, Fastify)    │
 │ PWA (React)  │ ◄─── SSE ───────  │                                        │
 └──────────────┘                   │  /api/*          web app API           │
                                    │  /api/device/v1  HMAC-signed device API│
 ┌──────────────┐  HTTPS + HMAC     │  /api/watch/*    contact pages (token) │
 │ SafeMate     │ ───────────────►  │  static          PWA files + SPA       │
 │ Guard ESP32  │                   │                                        │
 └──────┬───────┘                   │  job worker  (escalation, cleanup)     │
        │ SMS (SIM800L)             │  realtime    (LISTEN/NOTIFY → SSE)     │
        ▼                           └───────┬───────────────────┬────────────┘
 ┌──────────────┐  link in SMS/push         │                   │ Web Push (VAPID)
 │ Contacts'    │ ◄─────────────────────────┼───────────────────┘
 │ phones       │ ── /a/<token> page ──────►│
 └──────────────┘                   ┌───────▼────────┐
                                    │ PostgreSQL 16  │
                                    └────────────────┘
```

One process serves everything. It can run as several copies behind a load balancer: jobs are claimed with `FOR UPDATE SKIP LOCKED`, and real-time events go through Postgres `NOTIFY`, so every copy sees every event.

## Code map

| Path | What it does |
|---|---|
| `apps/api/src/server.ts` | Start-up: migrate → build app → start realtime and the job worker → listen; graceful shutdown |
| `apps/api/src/app.ts` | Fastify setup: security headers, rate limits, error handling, route scopes, static PWA |
| `apps/api/src/services/alerts.ts` | The alert engine: start, merge, notify tiers, escalate, acknowledge, resolve, watch views |
| `apps/api/src/services/auth.ts` | Sessions, login lockout, security events |
| `apps/api/src/services/devices.ts` | Device pairing, HMAC verification, replay protection |
| `apps/api/src/services/jobs.ts` | Database job queue with retry and backoff |
| `apps/api/src/services/realtime.ts` | `pg_notify` publish, `LISTEN` subscriber feeding SSE |
| `apps/api/src/services/push.ts` | Web Push to contacts and owner; removes dead subscriptions |
| `apps/api/src/services/sms.ts` | Server SMS (sms.net.bd, bulksmsbd.net, or log); daily cap; private send log |
| `apps/api/src/services/codes.ts` | One-time SMS codes for password reset and phone confirmation |
| `apps/api/src/worker.ts` | Job handlers: `escalate`, `cleanup` (every 10 min) |
| `apps/api/src/db/migrations/*.sql` | Schema (plain SQL, applied once each, in order) |
| `apps/web/src/pages/*` | Screens: Home (SOS), People, Device, History, Settings, Watch (contact), Invite |
| `apps/web/src/components/ActiveAlert.tsx` | Her live alert screen |
| `apps/web/public/sw.js` | Service worker: push notifications, app-shell cache (never caches `/api`) |
| `packages/shared` | Zod schemas and types shared by web and API; Bangladeshi phone normalisation |

## Data model (main tables)

- **users**: name, `phone_enc` + `phone_idx` (encrypted number + blind index, see below), argon2id hash, language (default `en`), `escalate_after_sec`, `initial_notify_count`, `safe_pin_hash` + `duress_pin_hash` (argon2id, both or neither)
- **sessions**: sha256 of the cookie token, expiry (30 days, sliding)
- **contacts**: name, `phone_enc` + `phone_idx`, relation, priority, `invite_version` (bump to revoke the old link), `accepted_at`
- **push_subscriptions**: belongs to a contact *or* a user
- **devices**: name, `secret_enc` (AES-256-GCM), last seen, battery, revoked
- **alerts**: source (`app_button`, `app_test`, `device_button`, `device_motion`, `device_test`), status (`active` → `acknowledged` → `resolved`), escalation level, last location and battery, `duress_at`, `hidden_from_owner`, `battery_warned_at`. A partial unique index allows **one open alert per user**.
- **alert_contacts**: snapshot of each contact at alert time (`contact_phone_enc` + `contact_phone_idx`), plus `tier`, `notified_at`, `sms_requested_at`, `sms_sent_at` (device), `owner_sms_at` (she opened her SMS app), `opened_at`, `ack_type`, `ack_at`
- **alert_locations**: the trail, deleted 30 days after resolve
- **alert_events**: timeline (created, notified, opened, coming, cant_help, escalated, resolved…)
- **phone_codes**: one-time codes (HMAC only, blind-indexed number, expiry, attempts); **sms_log**: what the server texted (index + purpose + result, no number or text)
- **jobs**, **device_nonces**, **login_failures**, **security_events**

## Alert lifecycle

```
start (app hold 3 s | device button | device motion after 15 s cancel window)
  │  idempotent per device clientRef; joins the open alert if one exists
  ▼
ACTIVE ── tier 1 = first `initial_notify_count` contacts by priority
  │        push now; device sources also get sms_requested → device texts them
  │        schedule escalate(level 1) in escalate_after_sec
  │
  ├─ contact taps "I'm coming" ─────────► ACKNOWLEDGED (escalation stops, she sees who)
  ├─ contact taps "I can't come" ───────► escalate now
  ├─ escalate job, nobody coming ───────► next tier notified; after everyone: reminders
  │                                       (stops at level 6)
  ▼
  ├─ battery ≤ 15% ─────────────────────► one "battery low" push to everyone alerted
  ├─ she enters the DURESS PIN ─────────► stays open, hidden_from_owner: everyone warned now,
  │                                       her app looks ended, location keeps coming quietly
  ▼
RESOLVED (she holds "I'm safe" or "mistake", with the alert PIN if set)
  contacts see "she is safe" for 24 h; the map is hidden at once; the trail is deleted after 30 days
```

Test alerts (`app_test`, `device_test`) notify tier 1 with a TEST label and never escalate.

## Operations

- `GET /api/health`: 200 when the database answers and no job is more than 2 minutes late; 503 otherwise (Docker healthcheck and uptime monitors use it).
- Nightly backups: `tools/backup.sh` (run by the `backup` service in docker-compose), restore with `tools/restore.sh`.
- Migrations run at start-up under an advisory lock; files marked `-- @hook` also run their code step from `db/data-migrations.ts` in the same transaction.

## Real-time

Every state change calls `publish()`, which does `pg_notify('safemate_events', {topic, alertId, kind})`. Each server copy LISTENs and passes the event to the SSE streams subscribed to `user:<id>` (her screens) or `alert:<id>` (contact pages). The browser then refetches through the normal API, so SSE only carries "something changed" and never any personal data. A ping every 25 seconds keeps mobile networks and proxies from closing the stream.

## Security model

| Threat | Control |
|---|---|
| Password guessing | argon2id; 5 failures in 15 minutes locks the phone number; route limit of 10/min; generic error; timing equalised for unknown numbers |
| Session theft | httpOnly, Secure (production) and SameSite=Lax cookie; only the sha256 of the token is stored; password change signs out other sessions |
| CSRF | every non-GET web request needs the header `X-SafeMate: 1` (a cross-site form cannot set it); SameSite cookie as well |
| XSS / clickjacking | strict CSP (`script-src 'self'`), `frame-ancestors 'none'`, React escaping, no `dangerouslySetInnerHTML` |
| Link leaks | links are `id.hmac` signed with a key derived from APP_SECRET; `Referrer-Policy: no-referrer`; watch links stop working 24 h after resolve; invite links can be reset |
| Fake device / replay | HMAC-SHA256 over method, path, time, nonce and body hash; ±5 minute window; each nonce stored and rejected if reused |
| Device secret leak from DB | encrypted with AES-256-GCM; key derived via HKDF from APP_SECRET, which is never stored in the DB |
| Cross-user access | every query is scoped by `user_id` (tested) |
| Location over-sharing | shared only during an alert; hidden after resolve; trail purged after 30 days; account deletion cascades |
| Abuse / flood | global 300/min per IP, tighter limits on login, alert start, resolve, PIN and watch actions; one open alert per user |
| Forced to stop an alert | optional alert PIN; duress PIN keeps the alert running while her phone shows it ended; the Guard's secret cancel does the same (DECISIONS D14) |
| Database or backup stolen | phone numbers AES-256-GCM encrypted with a keyed blind index for lookups (DECISIONS D17); device secrets encrypted; passwords and PINs argon2id; session tokens stored only as hashes |

## Front end

- React 19 with React Router 7; TanStack Query owns all server state, and SSE events invalidate the matching queries.
- Routes are code-split. Leaflet loads only when a map is on screen. The first load is about 95 KB gzip of app code plus the React chunk.
- Bangla is the default; all text is in `src/lib/strings.ts`. Numbers and dates use `Intl` with `bn-BD`.
- Holds instead of taps for dangerous actions (SOS 3 s, "I'm safe" and "mistake" holds), with vibration ticks. Keyboard accessible.
- The service worker stores the app's files on first visit (the build writes `precache.json`), opens pages from the phone when the network fails or takes more than 3 s, and shows push notifications. API calls are never cached.
- Offline: her profile and contacts are copied to the phone on every change; SOS without internet opens the SMS screen and is sent when the connection returns (`lib/pendingSos.ts`).
- Map tiles come from `GET /api/config` (`MAP_TILE_URL`), and the CSP `img-src` is built from the same setting.
