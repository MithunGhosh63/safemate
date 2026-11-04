# SafeMate Guard — Device API (for the firmware team)

The ESP32 talks to the SafeMate server over HTTPS. Every request is **signed** with the device secret, so the secret never travels over the network and a recorded request cannot be replayed.

Get `deviceId`, `deviceSecret` and the server address from the app: **Device → Add a device**. The secret is shown only once.

**The firmware is written:** [`firmware/`](../firmware/README.md) (Arduino, ESP32), with wiring, setup and test steps. A second reference that does the same over the network: `tools/device-sim/sim.ts` (run `npm run sim -- --help`).

---

## 1. Signing every request

Headers on every request:

| Header | Value |
|---|---|
| `X-SM-Device` | device id (uuid) |
| `X-SM-Timestamp` | current Unix time in seconds (UTC). Must be within ±5 minutes of the server → sync with NTP after WiFi connects |
| `X-SM-Nonce` | random string, 8–64 chars of `A-Z a-z 0-9 _ -`, **never reused** |
| `X-SM-Signature` | lowercase hex of `HMAC-SHA256(deviceSecret, canonical)` |
| `Content-Type` | `application/json` when there is a body |

```
canonical = METHOD + "\n" + PATH + "\n" + TIMESTAMP + "\n" + NONCE + "\n" + hex(SHA256(BODY))
```

- `PATH` is the full path including the query, e.g. `/api/device/v1/alerts/1f0c…/locations`.
- `BODY` is the exact bytes you send. For GET use an empty string (its SHA-256 is `e3b0c442…b855`).
- Errors: `401 device_auth_missing | device_clock_skew | device_unknown | device_bad_signature | device_replay`.

### ESP32 (Arduino) helper

```cpp
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include "mbedtls/md.h"

const char* API_HOST_BASE = "https://your-server.example";   // from the app
const char* API_PREFIX    = "/api/device/v1";
const char* DEVICE_ID     = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";
const char* DEVICE_SECRET = "the-secret-from-the-app";

static String toHex(const uint8_t* b, size_t n) {
  static const char* h = "0123456789abcdef";
  String s; s.reserve(n * 2);
  for (size_t i = 0; i < n; i++) { s += h[b[i] >> 4]; s += h[b[i] & 15]; }
  return s;
}

static String sha256Hex(const String& data) {
  uint8_t out[32];
  mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t*)data.c_str(), data.length(), out);
  return toHex(out, 32);
}

static String hmacHex(const char* key, const String& msg) {
  uint8_t out[32];
  mbedtls_md_context_t ctx;
  mbedtls_md_init(&ctx);
  mbedtls_md_setup(&ctx, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 1);
  mbedtls_md_hmac_starts(&ctx, (const uint8_t*)key, strlen(key));
  mbedtls_md_hmac_update(&ctx, (const uint8_t*)msg.c_str(), msg.length());
  mbedtls_md_hmac_finish(&ctx, out);
  mbedtls_md_free(&ctx);
  return toHex(out, 32);
}

// Returns HTTP status; response body in `resp`. method = "GET" or "POST".
int smRequest(const char* method, const String& path, const String& body, String& resp) {
  String fullPath = String(API_PREFIX) + path;
  String ts = String((long)time(nullptr));
  String nonce = String(esp_random(), HEX) + String(esp_random(), HEX) + String(millis(), HEX);
  String canonical = String(method) + "\n" + fullPath + "\n" + ts + "\n" + nonce + "\n" + sha256Hex(body);

  WiFiClientSecure client;
  client.setCACert(ROOT_CA_PEM);        // pin your server's root certificate (e.g. ISRG Root X1)
  HTTPClient http;
  http.setTimeout(8000);
  http.begin(client, String(API_HOST_BASE) + fullPath);
  http.addHeader("X-SM-Device", DEVICE_ID);
  http.addHeader("X-SM-Timestamp", ts);
  http.addHeader("X-SM-Nonce", nonce);
  http.addHeader("X-SM-Signature", hmacHex(DEVICE_SECRET, canonical));
  int code;
  if (strcmp(method, "POST") == 0) {
    if (body.length()) http.addHeader("Content-Type", "application/json");
    code = http.POST(body);
  } else {
    code = http.GET();
  }
  resp = http.getString();
  http.end();
  return code;
}

// After WiFi connects:
//   configTime(0, 0, "pool.ntp.org", "time.google.com");
//   while (time(nullptr) < 1700000000) delay(200);
```

For local testing over plain `http://`, use `WiFiClient` instead of `WiFiClientSecure`. **Production must use HTTPS.**

---

## 2. Endpoints

Base: `https://<server>/api/device/v1`

### `POST /heartbeat`
On boot, after reconnecting, and every 5–10 minutes.

```json
{ "battery": 87, "firmware": "0.1.0", "rssi": -67 }
```
Response:
```json
{
  "serverTime": 1793433600,
  "ownerName": "Farha",
  "smsName": "Farha",          // her name for SMS in English letters; "" = use "Your SafeMate contact"
  "settings": { "escalateAfterSec": 120, "initialNotifyCount": 2 },
  "contacts": [ { "name": "Rima", "phone": "+8801711000011", "priority": 1 } ],
  "activeAlertId": null
}
```
**Save `contacts`, `ownerName` and `smsName` in flash (Preferences/NVS).** They are needed to send SMS when there is no internet. Use `smsName` in SMS: it is always in English letters (she sets it in Settings → Name in SMS).

### `POST /alerts` — start an alert
```json
{
  "trigger": "button",              // "button" | "motion" | "test"
  "clientRef": "b17-0042",          // your own id for this alert; a retry with the same value returns the same alert
  "battery": 86,
  "location": { "lat": 23.8151, "lng": 90.4255, "accuracy": 8 }   // optional if no GPS fix yet
}
```
Response (201 new, 200 joined an already open alert):
```json
{
  "alertId": "f57d9921-…",
  "created": true,
  "firstTier": [ { "name": "Rima", "phone": "+8801711000011", "url": "https://…/a/…" } ],
  "status": "active",
  "escalationLevel": 1,
  "helpComing": false,
  "comingNames": [],
  "duress": false,
  "smsTargets": [ { "name": "Rima", "phone": "+8801711000011", "url": "https://…/a/…" } ]
}
```

### `GET /alerts/:id` — poll every 5–10 s while the alert is open
Same status object as above. React to it:
- `smsTargets` not empty → send them the SMS (section 3), then call `sms-sent`. New names appear here when the server escalates.
- `helpComing` turns `true` → vibrate the "help is coming" pattern once (**not** in silent mode).
- `duress` turns `true` → go to **silent mode** (section 4). From now on `smsTargets` lists everyone who must get the **warning SMS**, including people who already got the first SMS.
- `status` = `resolved` → stop the alert, stop GPS.

### `POST /alerts/:id/locations` — every ~30 s while open
```json
{ "locations": [ { "lat": 23.8153, "lng": 90.4258, "accuracy": 9, "recordedAt": "2026-10-31T09:03:20Z" } ], "battery": 85 }
```
Up to 50 points per call. Points recorded while offline can be sent later in one batch. Returns the status object.

### `POST /alerts/:id/sms-sent`
```json
{ "phones": ["+8801711000011"] }
```

### `POST /alerts/:id/sms-ack` — a contact replied "OK" to the SMS
```json
{ "fromPhone": "+8801711000011" }
```
Vibrate "help is coming" immediately (don't wait for the server), then report it when online.

### `POST /alerts/:id/resolve` — she held Cancel for 5 s
```json
{ "reason": "safe" }      // or "false_alarm"
```

### `POST /alerts/:id/duress` — secret cancel (tap, tap, hold Cancel 5 s)
No body. Someone may be forcing her to cancel. The alert **keeps going** on the server, every contact is warned (push + the warning SMS from `smsTargets`), and her phone app also shows the alert as ended. Returns the status object with `duress: true`.

---

## 3. SMS format

Keep SMS in plain English letters (GSM-7). A Bangla SMS holds only 70 characters per part, so it is split into many parts and is more likely to fail.

```
SafeMate SOS: Farha needs help. Map: https://maps.google.com/?q=23.81510,90.42550 Live: <url> Reply OK if you are coming.
```
- `Live: <url>` only when the server gave a URL (internet was available). Offline: send the map link only (115 characters, one SMS).
- SIM800L text mode can't join long SMS, so anything over 160 characters goes as separate SMS, split at spaces and never inside a link (the firmware's `splitSms`).
- People who got the offline SMS get one more when the live link is known: `SafeMate: live map for Farha. Tap to tell her you are coming: <url>`.
- When she ends the alert, everyone who got an SMS gets `SafeMate: Farha is safe now. Thank you for helping.`

Warning SMS after the secret cancel (to `smsTargets` when `duress` is true, or to every cached contact when offline):

```
SafeMate WARNING: Farha was forced to cancel, may be in danger. Do NOT call her. Go to her or call 999. Map: https://maps.google.com/?q=23.81510,90.42550 Live: <url>
```

---

## 4. Firmware behaviour (state machine)

```
IDLE ──SOS held 3 s───────────────────► ALERT
  │                                       ▲
  └─motion event (fall/struggle)────────► PRE-ALERT: vibrate, 15 s to cancel ──no cancel──┘
                                           ├─Cancel held 2 s──► IDLE
                                           └─secret cancel────► SILENT (the alert goes out quietly)

ALERT:
  1. read GPS (do not wait more than ~5 s for a fix; send without location if needed)
  2. SMS the first `initialNotifyCount` cached contacts at once — do not wait for internet
  3. if WiFi/hotspot available: POST /alerts, then report sms-sent for the numbers already texted
  4. loop: GPS every 30 s → POST locations; poll status; SMS new smsTargets; watch incoming SMS for "OK"
  5. offline escalation: if no "OK" and no internet after escalateAfterSec, SMS the next cached contacts
  6. Cancel held 5 s → POST resolve ("safe"); stop
  7. SECRET CANCEL: tap Cancel twice, then hold it 5 s (within ~3 s of the taps)
       → exactly the same short buzz and light-off as a normal cancel
       → POST /alerts/:id/duress (offline: SMS the warning text to every cached contact)
       → SILENT mode

SILENT (after the secret cancel, or when the status says duress: true):
  - no vibration, no LED, no sound, ever (someone may be holding her or the device)
  - keep GPS → POST locations every 30 s, keep polling, SMS the warning to smsTargets
  - leave silent mode only when status = resolved (she ends it later in the app)
```

Why tap-tap-hold: under stress she only needs one extra movement, it can't happen by accident in a pocket, and to anyone watching it looks like the normal cancel.

Battery (next firmware version): keep GPS and SIM800L off while idle and light-sleep the ESP32; wake it on the SOS button (GPIO33) or the MPU6050 motion interrupt (GPIO32). Send a heartbeat after waking.

## 5. Testing without hardware

```bash
npm run sim -- --id <deviceId> --secret <deviceSecret> alert --trigger button --resolve-after 120
```
Then open the alert link it prints (the `Live:` URL) on a phone, tap "I'm coming", and watch the simulator print the vibration.

Secret cancel after 20 s; the simulator keeps working silently and stops itself after 60 s (the alert keeps running on the server until she ends it in the app's Settings):

```bash
npm run sim -- --id <deviceId> --secret <deviceSecret> alert --duress-after 20 --stop-after 60
```
