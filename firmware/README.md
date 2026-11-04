# SafeMate Guard firmware (ESP32)

The wearable SOS button for SafeMate. Hold SOS for 3 seconds, or fall, or struggle, and:

1. The first people on her list get an **SMS from the device's own SIM** at once, with a map link. This needs no internet.
2. If the device has WiFi (a phone hotspot is enough), the alert also goes to the SafeMate server. Her people then get notifications, a live map and an "I'm coming" button, and the server decides who to text next.
3. With no internet, the device spreads the alert itself: the next people get an SMS every few minutes until someone replies **OK**.
4. When someone is coming (they tapped the button or replied OK), the device vibrates long-long.

Everything the server side expects is in [docs/DEVICE_API.md](../docs/DEVICE_API.md). `tools/device-sim` behaves the same way, so the app can be tested without this hardware.

Status: compiles for the ESP32 (Arduino core 3.3, 57% of flash with the partition below). The logic (buttons, motion rules, SMS text, signing) passes 94 checks on a computer. **Not yet run on real hardware.** That is the next job for the Hardware and Firmware roles.

---

## 1. Parts and wiring

From the group brief (section 5). Connect all grounds together.

| Part | Part pin | ESP32 | Note |
|---|---|---|---|
| MPU6050 | VCC / GND | 3V3 / GND | |
| | SDA / SCL | GPIO21 / GPIO22 | I2C |
| | INT | GPIO32 | not used yet (for sleep later) |
| NEO-6M GPS | VCC / GND | 3V3 / GND | |
| | TX / RX | GPIO16 / GPIO17 | GPS TX → ESP32 RX |
| SIM800L | VCC / GND | battery + / GND | **never** from the ESP32's 3V3/5V; 1000 µF capacitor at VCC |
| | TXD / RXD | GPIO26 / GPIO27 | divider on ESP32 TX → SIM RXD recommended |
| | RST | GPIO4 | the firmware resets a stuck modem |
| SOS button | | GPIO33 → button → GND | internal pull-up |
| Cancel button | | GPIO14 → button → GND | internal pull-up |
| Vibration motor | | GPIO18 → 1 kΩ → NPN base | diode across the motor |
| Buzzer | | GPIO19 | |
| LED | | GPIO2 | on-board LED |
| Battery level | | GPIO34 | 100 kΩ / 100 kΩ divider from battery + |

Pins can be changed in `safemate-guard/config.h`.

## 2. Set up the Arduino IDE (once)

1. Install **Arduino IDE 2**.
2. *File → Preferences → Additional boards manager URLs*: add
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. *Tools → Board → Boards Manager*: install **esp32 by Espressif Systems** (version 3.x).
4. *Tools → Manage Libraries*: install **TinyGPSPlus** (Mikal Hart) and **ArduinoJson** (Benoit Blanchon, version 7).

## 3. Put in your settings

1. In the SafeMate app: **Device → Add a device**. Copy the device ID and the secret. The secret is shown only once.
2. In the `safemate-guard` folder, copy `secrets.example.h` to **`secrets.h`** and fill in:
   - your WiFi (a phone hotspot works; up to 3 networks),
   - `SM_SERVER`: the app's address, e.g. `https://safemate.example.com`,
   - `SM_DEVICE_ID` and `SM_DEVICE_SECRET`.

   `secrets.h` is in `.gitignore`: **never commit it** (it has your WiFi password and the device secret).
3. Testing against a laptop on the same WiFi with no HTTPS: set `SM_SERVER "http://192.168.x.x:8080"` and `SM_ALLOW_HTTP 1`. Use this only for local tests.

## 4. Upload

Open `safemate-guard/safemate-guard.ino`. In the *Tools* menu:

| Setting | Value |
|---|---|
| Board | **ESP32 Dev Module** |
| Partition Scheme | **Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)** (the default fits too, but is 86% full) |
| Upload Speed | 921600 (use 115200 if uploads fail) |

Upload, then open the **Serial Monitor at 115200 baud** and type `status`.

## 5. Test each part on its own first

Do this on the breadboard before soldering anything. Type `status` in the Serial Monitor after each step.

| Part | How to check | What you should see |
|---|---|---|
| Buttons + motor | hold SOS 3 s | a tick every second, then a long buzz (and `[guard] alert started`). Hold Cancel 5 s to end it |
| MPU6050 | `status` | `motion sensor: ok`. "NOT found" → check SDA/SCL and 3V3 |
| GPS | `status` near a window or outside | `chars received` growing (0 = wiring), then `fix` with coordinates. First fix can take a few minutes |
| SIM800L | `status`, then `sms 01XXXXXXXXX hello` | `sim800l: ready`, signal above 10, and the SMS arrives. Not ready → power (see below), antenna, SIM balance |
| WiFi + server | `heartbeat` | `[net] heartbeat ok: <her name>, N contacts saved for offline SMS`. "device refused" → wrong ID/secret, or the device was removed in the app |
| Battery | `status` | volts and percent. "not connected / USB" when powered by USB only |

SIM800L restarting or "not ready": almost always weak power. It needs a good 18650, short thick wires and the 1000 µF capacitor (up to 2 A bursts).

Lab commands (type `help`): `sos`, `test`, `cancel`, `secret`, `fall`, `struggle` act like the real buttons and sensor, so the whole flow can be shown without touching the device. `at AT+CSQ` talks to the modem directly.

## 6. How she uses it

| She does | What happens | She feels |
|---|---|---|
| Hold **SOS** 3 s | alert | a tick each second, then one long buzz |
| Hold **SOS + Cancel** together 3 s | test alert (first people only, marked TEST, ends by itself after 3 min) | three short buzzes |
| Fall or struggle | 15 s warning, then the alert | a pulse every second |
| Hold **Cancel** 2 s during the warning | warning cancelled | one short buzz |
| Hold **Cancel** 5 s during an alert | "I'm safe": alert ends, everyone who got an SMS is told she is safe | one short buzz |
| **Tap, tap, hold Cancel** 5 s | **secret cancel**: looks and feels like the normal cancel, but every contact gets a warning ("forced to cancel, do NOT call her"), the alert keeps going and the device keeps sending her location silently | one short buzz, then nothing at all |
| Hold **SOS** 3 s while silent | the alert becomes normal again | one long buzz |
| Someone is coming | | long-long buzz (never in silent mode) |

The secret cancel also works during the 15 s motion warning: the alert then goes out silently. A silent alert is ended from the app (Settings → End a silent alert) once she is safe.

## 7. The SMS it sends

Plain English letters only: one SMS holds 160 characters, but Bangla only 70. The SIM800L can't join parts in text mode, so longer texts go as separate SMS, split at spaces and never in the middle of a link.

| When | Text (example) | SMS |
|---|---|---|
| Alert, offline | `SafeMate SOS: Farha Islam needs help. Map: https://maps.google.com/?q=23.81510,90.42550 Reply OK if you are coming.` | 1 |
| Alert, server chose them | same + ` Live: <their link>` | 2 |
| Got the offline SMS, link now known | `SafeMate: live map for Farha Islam. Tap to tell her you are coming: <link>` | 1 |
| Secret cancel | `SafeMate WARNING: Farha Islam was forced to cancel, may be in danger. Do NOT call her. Go to her or call 999. Map: …` | 1 (2 with link) |
| She is safe | `SafeMate: Farha Islam is safe now. Thank you for helping.` | 1 |
| Test | `SafeMate TEST from Farha Islam: this is only a test of her safety device, nothing to do. Map: …` | 1 |

Her name in these SMS is the **Name in SMS** she sets in the app (Settings), always in English letters. Without one, her name is used if it is in English letters. A name in Bangla letters can't travel in these SMS, so it would become "Your SafeMate contact". The app reminds Guard users to set one.

Replies counted as "I'm coming": OK, OKAY, YES, Y, COMING, ASCHI (any case, first word).

## 8. Motion detection: record data and tune it (Sensing & ML role)

The first rules are in `src/core/motion.h`:

- **Fall**: almost 0 g for at least 60 ms, then more than 2.5 g within 1 s.
- **Struggle**: 8 jolts above 2.3 g within 3 s, at **irregular** gaps (running is just as hard but regular, so it doesn't count).
- After an event, nothing new for 20 s.

To record data: **hold Cancel while powering on** → RECORD mode. The Serial Monitor prints `ms,ax,ay,az,gx,gy,gz,label` 50 times a second. Press SOS to change the label (0 normal → 1 fall → 2 struggle → 3 running/other). Copy the output into a `.csv` file. The same data can train a small model (e.g. Edge Impulse) that replaces `MotionDetector` with the same `Fall` / `Struggle` events.

Measure false alarms by wearing it for a day in normal life: every warning that was not a real event counts. The 15 s warning and the Cancel hold exist because some false alarms will always happen.

## 9. Code map

```
safemate-guard/
  safemate-guard.ino   setup, loop, Serial commands, RECORD mode
  config.h             pins and timings          secrets.example.h  → copy to secrets.h
  guard.*              the state machine (idle, motion warning, alert, silent)
  net.*                WiFi + HTTPS + signed requests, in its own task; retries until delivered
  modem.*              SIM800L: send SMS, read "OK" replies, in its own task
  gps.*  imu.*  power.*  feedback.*  store.* (contacts kept in flash for offline SMS)
  src/core/            pure logic, no Arduino: gestures, motion rules, SMS text, phone numbers,
                       request signing, offline escalation, location buffer
test/                  logic tests that run on a computer: sh firmware/test/run.sh
```

Networking and the modem run in their own FreeRTOS tasks, so a slow server or a 10 s SMS never blocks the buttons. The request signature is checked against values made by the server's own code (`test/test_core.cpp`, "signing").

## 10. Not done yet

- **Battery life**: the ESP32 and GPS stay on (estimated 15–20 hours on one 18650; measure it). Next: light sleep woken by the SOS button or the MPU6050 INT pin (GPIO32), and the GPS power-save mode.
- **OLED and MAX30102** (optional parts) are not used yet.
- **Over-the-air updates**: the partition has room for it; not built.
- **SIM800L is 2G**: fine for the project; a 4G module (A7670) for a real product (PROBLEMS P22).
- **Contacts in flash are not encrypted**: turn on ESP32 flash encryption for a real product.
