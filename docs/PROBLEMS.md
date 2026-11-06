# Problem register

Every real-world problem SafeMate has to handle, what handles it, and what is still open.
Status: **Solved** (built and tested) · **Partly** (works, with a known gap) · **Planned** (designed, not built).

## In the emergency

| # | Problem | What handles it | Status |
|---|---|---|---|
| P1 | She can't unlock the phone and find the app in time | SOS ring is the first thing on the home screen; install as an app; one 3 s hold; the app opens even with no internet. Long-pressing the app icon (Android) offers SOS (a 5-second countdown she can cancel, then the SOS goes), Siren and Fake call. The Guard button works without the phone at all | Partly. A web app can't be triggered from the lock screen or by a button press (see P17) |
| P2 | Accidental triggers and false alarms frighten contacts | 3 s hold; 15 s vibrate-and-cancel window for motion; "it was a mistake" ending tells contacts clearly; test mode | Solved |
| P3 | Contacts miss or ignore the alert | Push with `requireInteraction`; device SMS; automatic escalation to the next tier; reminders once everyone is told; "I can't come" escalates at once; the **Safety check** on Home names the people who can't get alerts yet and offers to invite them again | Solved |
| P4 | Contacts don't have the app | Plain web link works in any browser; no account needed | Solved |
| P5 | She doesn't know if anyone is coming | "I'm coming" shows on her screen in real time with names; the Guard vibrates a "help is coming" pattern; an SMS reply "OK" counts too | Solved |
| P6 | No internet (hers), or contacts without the app | Guard: SMS to cached contacts, offline escalation, location batch uploaded later. App: her people's numbers are kept on the phone; with no internet, SOS opens a screen of "SMS Rima" buttons that open the phone's SMS app with her map location filled in; the app itself opens offline (service worker precache); the alert goes to the server by itself when the internet is back. Online, people without notifications get an "SMS them" button with their live link, and (with a gateway) an automatic SMS from SafeMate | Solved |
| P7 | GPS is slow or weak indoors | Alert is sent after at most 3.5 s even without a fix, then location follows; accuracy circle on the map; Google Maps link for contacts | Solved |
| P8 | Attacker forces her to cancel | Optional alert PIN: ending an alert needs it. A second, secret duress PIN makes her phone look exactly like "I'm safe" while the alert keeps going: every contact is warned at once ("she may be forced", no call button so her phone doesn't ring), her location keeps going quietly, and nothing about it shows on her phone (no push, history looks ended). Later she ends it in Settings with the real PIN; that form answers the same either way | Solved in the app. See P28 and P29 for the known gaps |
| P9 | Police | Call 999 button on her alert screen and on the contact page; national helplines (999, 109) on the home screen (P36) | Partly. No direct 999 dispatch integration exists to connect to |
| P10 | Battery dies during an alert | Location every 15 s (app) / 30 s (device), not continuous; wake lock only while alerting; battery level sent with each location; at 15% or less every alerted contact gets one push ("her location may stop soon") and a warning on their page | Solved. Phone battery is only readable in Chrome on Android; iPhone browsers don't report it (the Guard reports its own) |
| P34 | She can't press anything: knocked out, phone taken or switched off, or too scared to act (for example on the way home at night) | **Safe trip** (check-in timer): she sets how long she needs (15 min to 2 h, extendable, 12 h at most). At the time her phone gets a reminder; 5 minutes later the **server** starts the alert with the last place her phone reported, so it works even if the phone is off. Ending a trip needs the alert PIN when one is set, and the duress PIN looks like "I'm here" while everyone is warned. Contacts see "she didn't check in", the time she should have arrived, and her trip note | Solved. Her location updates only while the app is open (a web app can't track in the background); the native app will (P17) |
| P35 | She needs to get away from someone without a scene (harassment on a bus, someone following her, a pushy man) | **Fake call**: her phone rings like a normal incoming call (now, or after 10 s, 30 s or 1 min), with the caller name she picks (default "Ammu"). Answering shows a call timer, and if the phone has a voice for her language it says a short line ("I'm close by, I'm coming to get you"). Generic call screen; nothing is sent anywhere; the screen stays on while waiting | Solved. A web page can't ring while the phone is locked or the app is closed (native app, P17) |
| P36 | She doesn't know which number to call (a 2024 national survey found about half of women don't know where to report violence) | **Helplines** on the home screen, tap to call, works offline: 999 (police, fire, ambulance; harassment and stalking count as emergencies), 109 (violence against women and children: rescue, legal and counselling help), 1098 (children), 16430 (free government legal aid). Checked November 2026 | Solved. Recheck the numbers once a year |
| P37 | Afterwards there is no evidence of what happened | **Sound recording** (opt-in in Settings; the microphone is asked for then, not in an emergency): 30-second clips uploaded one by one during an alert, so a taken phone loses at most the last 30 s. Her people hear them while the alert is on; she keeps and downloads them in History. Encrypted at rest with their own key, 30 minutes per alert at most, deleted 30 days after the alert. Not during a duress alert (Android shows a microphone dot) | Solved. Records only while the app is open (native app, P17). Legal use depends on the case |
| P38 | Family wants to see her get home, but not to track her all the time | **Trip follow**: when she starts a safe trip she can pick up to 3 people. They get a link (notification, or SMS from the server) with her live location while the trip is on, the time she should arrive, and the status; "arrived safely" when she taps I'm here. The link shows no location after the trip and closes 6 hours later | Solved |
| P42 | A new user doesn't finish setting up, so her first real alert reaches nobody | First-run setup right after "Create account": add people, invite links, notifications, location, a test alert, one per screen; the Safety check on Home keeps showing what is missing | Solved |
| P43 | She needs attention right now, with no time to call anyone | **Siren**: loud alarm and flashing screen, offline; a hold sends the SOS too | Solved |
| P44 | Her people worry and want to know where she is, without tracking her | **"Where are you?"**: they ask (once an hour), she shares for 15 minutes or says "not now", which they are never told | Solved |
| P45 | Her people don't know where the nearest police or hospital is | The contact's alert page lists the closest thanas and hospitals (OpenStreetMap), with directions and phone, and always offers a Google Maps search for police and hospitals around her | Solved. OpenStreetMap is thin outside cities; the Google Maps search covers it |
| P46 | She doesn't know whether help is close, or still far away | After "I'm coming" a contact can share where they are; her alert screen shows "Rima Akter: 3 km away" or "very close now". Only she sees it, only while the alert is open; "I can't come" or the end of the alert deletes it | Solved. Updates only while the contact's page is open |
| P47 | Months later, an alert would no longer reach anyone (a new number, notifications off), and nobody notices | Once a month without a test alert, one daytime notification asks her to send one; the Safety check shows what is wrong | Solved |

## Privacy and safety of the platform

| # | Problem | What handles it | Status |
|---|---|---|---|
| P11 | The app being used to track her (by a partner or family) | Location only during alerts and a safe trip she starts herself (the trip's location and note are deleted when it ends, and contacts see them only if she doesn't check in); no background tracking; trail hidden after resolve and deleted after 30 days; contacts see nothing between alerts | Solved |
| P12 | Alert links forwarded or leaked | Signed unguessable tokens per contact; no-referrer; links stop 24 h after resolve; invite links can be reset | Solved |
| P13 | Account takeover / forgotten password | argon2id, lockout after 5 failures, rate limits, generic errors, password change signs out other sessions. With an SMS gateway: forgot password by SMS code (signs out everywhere), phone confirmation; codes hashed, 10 min, 5 tries, 1/min and 5/h per number, daily SMS cap | Solved once a gateway account is set up (code is ready; off by default) |
| P14 | Fake or replayed device alerts | HMAC signature, ±5 min clock window, nonce replay table, device revoke | Solved |
| P15 | Names and numbers stored in plain text | Every phone number is stored AES-256-GCM encrypted with a keyed HMAC index for lookups; names (hers, her people's and their copies), "Name in SMS", trip notes and the names inside alert timelines are stored sealed too. The key comes from APP_SECRET, which is never in the database, so a stolen database or backup shows neither who she is nor who she trusts. A test checks nothing is stored in plain text | Solved |
| P16 | Lost or stolen Guard / phone | Revoke the device in the app; Settings → "Where you're signed in" signs out one phone or all others; changing the password signs out everywhere | Solved |
| P39 | Someone who knows her password signs in on their own phone | Every new sign-in sends a notification to her phones ("Chrome on Windows… if this wasn't you"), and Settings lists every signed-in browser with "Sign out" | Solved |
| P40 | Someone comes close while she is looking at SafeMate | Quick exit (turned on per phone in Settings): an Exit button on every screen opens Google in place of the app; Back does not return to it; the alert, if any, goes on | Solved |
| P41 | Users don't know what is kept about them, or for how long | Privacy policy and terms pages (English and Bangla), linked from "Create account" and Settings; every retention period in them is enforced by the cleanup job | Solved. Needs a review by someone who knows Bangladesh law before a public launch |
| P48 | She forgets her password, and SMS is not set up (the free launch) | A recovery code made in Settings (with the password), written on paper: phone number + code + new password. One use; counts towards the password lockout; signs out everywhere else and sends the new sign-in notice | Solved. Without a code or SMS the account can't be recovered, by design |
| P51 | Someone checks her phone and finds her alert history | History → "Delete from history" with her alert PIN or password removes an alert for real; with the duress PIN, or for a silent alert still running, it is only hidden, so help goes on. Settings → "Your data" downloads everything kept about her (with the password) | Solved |

## Platform limits

| # | Problem | What handles it | Status |
|---|---|---|---|
| P17 | PWA cannot run in the background (shake, power button, voice code) | The Guard device covers hands-free triggers now; native Android app later | Planned |
| P18 | iPhone push only works after "Add to Home Screen" (iOS 16.4+) | Invite page explains it and offers the step; SMS from the Guard still reaches iPhones | Partly |
| P19 | Low-end phones and slow mobile data | Text files are sent brotli-compressed by the app server itself (no proxy needed); lazy pages and map; measured on 3G-like data with a 4x slower CPU: first screen in ~3.3 s and 139 KB (was 7.3 s and 518 KB). The offline copy keeps only Latin fonts (200 KB in the background on a first visit, was 485 KB); Bangla fonts are cached when first used, and English pages never load them; pages open from the phone if the network gives no answer within 3 s | Solved. The rest is mostly React itself |
| P20 | OpenStreetMap tile policy forbids heavy use | Tile server is a setting (`MAP_TILE_URL`, `MAP_TILE_ATTRIBUTION`); the security policy follows it automatically. OSM is fine for development and the course demo | Partly. Pick a provider (MapTiler, Stadia, or self-hosted) and set it before launch |
| P21 | Web Bluetooth only on Android Chrome; HC-05 (classic BT) not supported at all | Guard talks to the server over WiFi/hotspot and SMS instead; BLE pairing later with the native app | Partly |
| P22 | SIM800L is 2G; BTRC plans to phase out 2G by Dec 2029 | Works now for the course project. Next hardware revision: A7670 (4G) | Planned |
| P23 | Device clock is wrong, so signatures fail | Firmware syncs with NTP after WiFi; server allows ±5 min; clear `device_clock_skew` error | Solved (documented in DEVICE_API.md) |
| P24 | Bangla SMS is split into many parts | SMS in English letters (GSM-7), about 2 parts | Solved |

## Running it for real

| # | Problem | What handles it | Status |
|---|---|---|---|
| P25 | Server down during an emergency, or data lost | Guard SMS path does not need the server; offline SOS by SMS from the phone; jobs survive restarts in the DB; `/api/health` fails (503) when the database is down or escalations run late; daily database backups kept 14 days, made by the server itself on a laptop (`npm run backup`, `npm run restore`) or by the Docker backup service; the admin page shows late jobs and the last backup | Partly. Point an uptime monitor (e.g. UptimeRobot) at `/api/health`, and copy backups off the laptop |
| P26 | Wrong phone number for a contact | Each contact's invite page asks "Is this your number? 01711-•••678"; "No" notifies her at once and People marks it; editing the number asks again. People page and the Safety check show who can't get alerts yet; with a gateway SafeMate can also text the invite | Solved for contacts who open their link. A contact who never opens it can't confirm |
| P27 | HTTPS required for GPS, push and install | Caddy in docker-compose gets certificates automatically | Solved |
| P28 | Attacker makes her use "Forgot your PIN? Use your password" | The password still ends the alert (needed if she truly forgets the PIN), and her phone looks the same. But her people are told "it was ended with her password, not her PIN, please call her" (push, and SMS for those who got the SOS by SMS), and their page shows that with a call button instead of "she is safe". The duress PIN is still the safer habit | Solved: nobody is left thinking she is safe without a check |
| P29 | Attacker makes her hold Cancel on the Guard | Secret cancel: tap Cancel twice, then hold it. Looks and feels like a normal cancel; the server keeps the alert going, every contact gets a warning SMS and push, the device goes silent (no buzz, no light) but keeps sending location, and her phone app shows nothing. Offline, the device texts the warning to its cached contacts | Solved in server, simulator and ESP32 firmware (compiled; to be tried on the real device) |
| P30 | Silent alert stops sharing location if she closes the app or reloads | The id stays in memory only (nothing on the phone shows it), and the app asks the server on start and whenever it comes back to the screen, so sharing resumes by itself. While the app is fully closed nothing is sent from the phone; the alert keeps running, contacts keep the last location, and the Guard keeps sending | Solved for reloads and reopening. A closed browser can't send (web limit; the Android app would) |
| P49 | A screen crashes on someone's phone: a blank page, and nobody knows | Any crash shows "Something went wrong" with Reload, Call 999 and Call 109; crashes and uncaught errors are reported to the server without personal data and listed, grouped, on the admin page | Solved |
| P50 | The people who run it can't tell whether SafeMate works for its users | Admin page (`ADMIN_PHONES`): accounts, weekly use, how many have trusted people and notifications, how often someone came and how fast, server health. Counts only | Solved |
| P32 | Her name in Bangla letters can't go in a device SMS (GSM-7) | "Name in SMS" (English letters) in Settings; sent to the Guard with each heartbeat and used in SMS from her phone too; the app warns Guard users who need one | Solved |
| P33 | Device battery lasts about a day | ESP32 and GPS stay on; WiFi only when needed | Planned: light sleep with button / motion-sensor wake, GPS power save |
| P31 | APP_SECRET lost or leaked | Leaked: put the old key in `APP_SECRET_OLD`, a new one in `APP_SECRET`, restart: all numbers, device secrets and sound clips move to the new key in one transaction; devices keep working, nobody re-enters anything; old links work until `APP_SECRET_OLD` is removed (at once for a leak). A wrong or mistyped key stops the server before it writes anything (a fingerprint of the key is kept in the database). Lost: data can't be recovered, so it must be kept in a password manager, apart from the backups | Solved for a change or leak. Losing the key is still unrecoverable by design |

## University project notes

| # | Problem | What handles it | Status |
|---|---|---|---|
| U1 | Proposal and report text must be the group's own words (AI-writing checks) | The brief gives facts and structure only; each member writes their own section | Open |
| U2 | Paper references (DOIs) suggested by other AI tools may be wrong | Check every DOI on doi.org / IEEE Xplore before citing | Open |
| U4 | Firmware must work before the hardware is ready | Firmware written, compiled for the ESP32, logic tested on a computer (94 checks, request signatures match the server's); lab commands over the Serial Monitor act like the buttons and sensor | Solved; the hardware test is next |
| U3 | Budget under 5,000 BDT | ESP32 + MPU6050 + NEO-6M + SIM800L + 18650 power, core parts about Tk 3,345; about Tk 4,200 with the optional parts and delivery (see the group brief) | Solved |

## Engineering issues found and fixed while building

- Login race where the redirect after sign-up went to the wrong page → set the target before updating the session cache.
- Hold-to-end button hidden under the bottom nav during an alert → nav hidden while an alert is active.
- Late location upload after an alert ended returned 409 → stop sending when the alert is resolved; drop pending points.
- "Push sent" logged when the contact had no devices → only logged when at least one push is sent.
- Bangla possessive "-এর" breaking onto a new line after names → word-joiner inserted in the formatter.
- Rate limiting blocked the test suite → test bypass, plus a dedicated rate-limit test.
- With no internet, SOS stayed on "Sending…": the data library pauses requests while the browser is offline → requests always run, and the app's own offline fallbacks take over.
- After an offline reload the app had no profile to open with: login saves the profile without fetching it → the phone's copy is now updated on every change, not only on fetch.
- Map markers showed through the PIN sheet → the map keeps its layers to itself (`isolation`).
- The notch spacing helper removed the header's own padding → it now adds space instead of replacing it.
- "End a silent alert" first said whether one was running, which would tell an attacker the earlier "I'm safe" was fake → it now always gives the same answer.
- A motion trigger from the Guard made a silent alert visible again on her phone → only her own SOS press in the app does that.
- A silent alert started from the Guard could be ended from Settings with any input when she had no PIN → ending a silent alert now always needs the PIN or the account password.
- Device SMS over 160 characters: SIM800L text mode can't join parts → split into separate SMS at spaces, with "Map:" / "Live:" kept next to their links.
- The firmware sent a JSON content type with empty POST bodies → only with a body (and a server test sends requests exactly as the firmware does).
- One SMS-code query failed because Postgres guessed a parameter's type as text → explicit casts.
- After SafeMate texted a contact, her own "SMS them" button said "SMS opened" → each SMS now records who sent it (Guard, server or her phone) and the wording follows.
- A missed safe trip's push could go out before the trip details were saved, so contacts got the general "needs help" text → the trip details are saved in the same transaction that starts the alert.
- Reading the whole .env in the web build config (to follow PORT) also pulled in NODE_ENV=development, which quietly turned the production build into a development build (after sign-up the app went to Home instead of People) → only the PORT line is read; the browser test caught it.
- The app server's security header blocked the microphone for the whole site (`microphone=()`), so recording could never start → it now allows the microphone for this site only.
- Many browser-test runs in one day used up the dev SMS cap (300/day), and the test waited for an SMS that was never sent → the cap worked as designed; the test notes say to raise it for testing.
- A mistyped APP_SECRET would have started the server and written new phone numbers under a different key than the old ones, mixing the data → the server now checks the key against a fingerprint in the database and refuses to start.
- After a laptop slept, the free tunnel and the server's live-update connection could die without any error, so the phone link or live updates stopped until a manual restart → `npm run tunnel` checks the link every 30 s and starts a new tunnel (and gives the server the new link) when it stops answering; the live-update connection is checked every 30 s and replaced when it doesn't answer.
