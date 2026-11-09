# Decisions

Short records of choices that shape the system. Each one says what was decided, why, and when to revisit it.

### D1. Web app (PWA) first, native app later
Installable from the browser with no store review, one codebase, and it works on cheap Android phones. A PWA cannot run in the background (no shake, power-button or voice trigger) and push on iPhone needs install. The Guard device and a later native app cover those gaps (see PROBLEMS P17).

### D2. TypeScript end to end: Fastify + PostgreSQL + React
One language for API, web, shared validation and the simulator, so a schema change breaks the build in every place it matters. Fastify is fast and has first-class hooks for security. Postgres gives transactions, row locks, a job queue (`SKIP LOCKED`) and pub/sub (`NOTIFY`) without extra services. Revisit when a single Postgres is the bottleneck (far away).

### D3. Plain SQL instead of an ORM
The alert engine relies on row locks, partial unique indexes and `SKIP LOCKED`. Writing that SQL directly is clearer and easier to audit than ORM workarounds. Migrations are numbered `.sql` files applied once under an advisory lock.

### D4. Contacts don't need accounts
In an emergency a contact must act in seconds, and asking her mother to sign up first is a failure. Each contact gets an unguessable signed link (invite) and each alert gets a signed watch link per contact. Links can be revoked by bumping `invite_version`. The cost is that links can be forwarded, so they show only what that contact needs and expire after the alert.

### D5. The device sends the SMS, not the server
SMS gateways in Bangladesh charge per message and need sender registration. The Guard has its own SIM, so SMS works with **no internet at all**, which is the case that matters most. The server tells the device who to text (`smsTargets`), and the device reports back. App-only alerts reach contacts by push, and by SMS sent from her own phone (D15).

### D6. Live updates with Server-Sent Events + Postgres NOTIFY
One-way updates are all the screens need. SSE runs over normal HTTP, reconnects by itself and passes through proxies. NOTIFY makes it work across several server copies. Events carry no personal data, only "alert X changed", and clients refetch with their own credentials.

### D7. Location only during an alert
SafeMate never tracks in the background. That protects women from a controlling partner or family member who could otherwise use the app to watch them. The trail is hidden from contacts once she is safe and deleted after 30 days.

### D8. Holds, not taps, for big actions
Start SOS = 3 s hold. End alert = hold. This stops pocket triggers and stops someone else from cancelling with a quick tap. Motion alerts from the device get a 15 s cancel window with vibration first.

### D9. Escalation in tiers with a timer
Telling all ten contacts at once causes panic and people assume someone else will help. Tier 1 (default 2 people) is told first. If nobody says "I'm coming" within the wait time (default 2 minutes), the next people are told. "I can't come" escalates immediately. She chooses both numbers in Settings.

### D10. Test alerts never escalate
People only trust a safety button they have tried. A test alert reaches tier 1 marked TEST and stops there.

### D11. HMAC request signing for the device (not a bearer token)
A token in an HTTP header can be copied from a log or a proxy. With HMAC the secret never leaves the device, and timestamp + nonce stop replays. The secret is encrypted at rest in the DB.

### D12. English by default, Bangla one tap away
The interface opens in English (decided 31 Oct 2026); Bangla is one tap away on the welcome page and in Settings, and her choice is remembered on the phone and in her account. All copy lives in one dictionary with identical keys, so both languages always have every screen. The Hind Siliguri font covers both scripts. SMS stays in English letters because Bangla (UCS-2) fits only 70 characters per part.

### D13. One container serves API and PWA
Simple to deploy on a single VPS with Docker Compose and Caddy for HTTPS. The static files can move to a CDN later without code changes.

### D14. Duress PIN: look ended, keep going
If someone forces her to stop the alert, the worst outcome is that it actually stops. With an alert PIN set, ending needs the PIN; the secret duress PIN gives the exact same screen as "I'm safe", but the server keeps the alert open, warns everyone at once and keeps taking her location. Her own views (active alert, history, timeline) are masked to look ended at that moment, and nothing is pushed to her phone. The "end silent alert" form always answers the same, so it can't be used to check. The password fallback for a forgotten PIN ends alerts for real, but her people are then asked to call and check on her (PROBLEMS P28). The Guard has the same thing as a button pattern (tap, tap, hold Cancel), and its warning goes out by SMS too (PROBLEMS P29).

### D15. SMS from her own phone, not from the server
The web can't send SMS, but an `sms:` link opens her messaging app with the number and text filled in, so she only presses Send. This costs nothing and works with no internet. It covers app-only users (no Guard) and contacts who never turned on notifications. A paid server SMS gateway can be added later for SMS without the extra tap.

### D16. Offline-first SOS
Her people's names and numbers and her profile are kept on the phone (cleared on log out). The service worker stores the app's files on first visit, so the app opens with no network. An SOS pressed offline is saved on the phone and sent automatically when the connection returns, while the SMS screen lets her reach people right away.

### D17. Phone numbers encrypted, found by a blind index
Who a woman trusts, and their numbers, is exactly what an abuser would want from a leaked database. Every number is stored AES-256-GCM encrypted (with "phone" as associated data, so a ciphertext can't be moved to another column) plus HMAC-SHA256(phone) under a separate derived key for exact-match lookups and uniqueness. Both keys come from APP_SECRET via HKDF and never touch the database. Cost: no partial search on numbers (not needed), and APP_SECRET becomes critical to keep (PROBLEMS P31). Names followed later (D42). Migrations can now carry a code step (`-- @hook`, `data-migrations.ts`) for changes SQL can't do; it runs in the same transaction, so a failed conversion changes nothing.

### D18. Backups with plain tools
A small `postgres:16-alpine` service runs `pg_dump` every 24 hours into `./backups` (owner-only files, written to a temporary name first, 14 days kept). Restore is one script that checks the file before touching the database and restores in a single transaction. No extra backup product to learn or pay for. Off-server copies are left to the operator (e.g. rclone to cloud storage) until there is a real server.

### D19. Firmware: pure logic + tasks + "deliver until done"
Everything that can be decided without hardware (button gestures, motion rules, SMS texts and splitting, phone numbers, request signing, offline escalation) is plain C++ in `firmware/safemate-guard/src/core`, tested on a computer, with the signature checked against the server's own code. The hardware layer runs networking and the SIM800L in their own FreeRTOS tasks, so a slow server or SMS never blocks the buttons. The main loop never calls the server directly: it records what the server should know, and the network task delivers each item, oldest first, whenever there is a connection. That is how an alert started in a dead zone still reaches the history, in the right order, when WiFi returns. SMS always go first, from the device, before any network step.

### D20. Server SMS: optional, cheap to run, private
A gateway costs money per SMS, so nothing depends on it. Without one, the Guard and her phone still text people. With one, it covers what the phone can't: password reset, proving the number is hers, invites, and alert SMS to people who can't get notifications. Alert SMS go only for alerts started in the app (the Guard texts people itself) and never for tests. Each person gets one SOS SMS per alert, plus the duress warning and "she is safe". Codes are stored as an HMAC under their own derived key, and the SMS log holds only the number's keyed index, no number and no text. A daily cap protects the balance. Two Bangladeshi gateways are supported behind one small interface (sms.net.bd, bulksmsbd.net). Adding another is one class.

### D21. "Name in SMS"
Bangla letters turn an SMS into Unicode (70 characters per part), and the Guard's SIM800L can't send them at all. Rather than transliterate automatically (and get names wrong), she chooses her name for SMS in English letters. If her name is already in English letters, it is used as is.

### D22. Safe trip runs on the server
A check-in timer on the phone fails exactly when it is needed: the phone is switched off, taken, or the browser stops the page. So the phone only starts the trip; the time is kept in the server's job queue (the same one that escalates alerts), and the alert starts there with the last location the phone sent. Two jobs per due time (reminder, then alert after 5 minutes) carry the time they were made for, so an extension simply makes the old jobs do nothing. A finished trip keeps no note and no location. Ending a trip uses the same alert PIN and duress PIN as ending an alert, because "I'm here" is just as easy to force.

### D23. Fake call and helplines stay on the phone
A fake call is only useful if nobody can tell it is fake, so the screen is a plain, generic call screen (not SafeMate's look and not a copy of any phone brand), and the caller only "speaks" when the phone has a voice for her language; a wrong-language voice would give it away. Nothing is sent to the server: there is nothing to log and nothing to leak. The sound is made in the browser (no audio files), started from her tap because browsers block sound that a tap didn't start. The helpline numbers are part of the app, so they work with no internet; they need checking once a year.

### D24. Safety check is worked out on the phone
An alert is only as good as the people it reaches. Most of what can go wrong is on her phone (location or notifications blocked, not installed) or visible to her already (who opened their invite), so the check is computed in the app from data it has, plus two facts from the server: whether her own phone gets notifications and when she last tested. Every missing piece has a button that fixes it there and then, and the card shrinks to one line when all is set, so it never nags.

### D25. Sound recording: short clips, opt-in, never in secret mode
Clips of about 30 seconds are uploaded as soon as each ends, so a phone that is taken or smashed loses at most the last 30 seconds; a long recording uploaded at the end could be lost entirely. It is off by default and the microphone is asked for when she turns it on, so no permission prompt appears in an emergency. Clips are encrypted with their own key derived from APP_SECRET, tied to their alert and position, capped at 30 minutes per alert, and deleted with the location trail after 30 days. Her people hear them only while the alert is on, like her location. It never runs in a duress alert, because the microphone indicator on Android could show that the alert is still going.

### D26. Trip follow is per trip, chosen by her
Watching someone get home is different from tracking them. She picks the followers each time (at most 3), they see her only while that trip is on, and the link closes 6 hours after it ends. Followers are told by notification, or by SMS when the server can send one, with an "SMS the link" button for anyone else. After the duress PIN they are never told she arrived; the follow page shows the alert instead.

### D27. The app server compresses its own files
Production runs behind Caddy, which compresses, but demos and simple setups don't. The build writes brotli and gzip copies and the server sends them (`preCompressed`), so the app is small on the wire however it is run. The offline copy keeps only the Latin fonts; Bangla fonts are cached the first time they are used, which keeps a first visit on slow data light.

### D28. Changing APP_SECRET happens at start-up, in one transaction
A separate "rotate" command is easy to forget or to run against the wrong database. Instead the server keeps a short public fingerprint of its key in the database and compares it at every start: same key, nothing to do; previous key given in `APP_SECRET_OLD` matches, move everything (phone numbers re-encrypted and re-indexed, device secrets, sound clips) in one transaction under an advisory lock, then record the new fingerprint; anything else, stop with a clear message. Old links keep verifying against the previous key only while `APP_SECRET_OLD` is set, so removing it is how a leaked key is cut off. One-time SMS codes can't be moved (only their HMAC is stored) and are simply dropped.

### D29. The siren is generated, not a sound file
Two square waves swept by a slow wave give the familiar rising-falling alarm, through a compressor so it is as loud as the phone allows. Nothing to download or cache, so it works offline from the first run. The screen flashes twice a second, below the rate that can trigger seizures.

### D30. "Where are you?" is opt-in each time, and "no" is invisible
A family member who controls her should not be able to track her or to learn that she refused. So every ask needs her tap, sharing lasts 15 minutes and goes to that one person, one ask per person per hour, and the person who asked sees the same "asked at 10:32" whether she ignored it or said "not now". The location is deleted when sharing ends.

### D31. Nearby help comes from OpenStreetMap, through our server
The contact's page asks our server, never Overpass directly: the contact sends no coordinates, her location is rounded to about 1 km before it leaves our server, and each area is cached for a day, which also keeps us far below Overpass's fair-use limits. OpenStreetMap coverage of thanas and hospitals in Bangladesh is good in cities and patchy elsewhere, so the section simply does not appear when nothing is found. A paid places API can replace it later behind the same endpoint.

### D32. Quick exit is a per-phone choice, and does not log her out
A visible Exit button helps only someone who needs it, and on a shared phone it could itself raise questions, so it is off until she turns it on, and the choice is kept on that phone only. Leaving keeps her logged in, because the next time she opens SafeMate it may be to send an SOS, and typing a password then costs time.

### D33. Every retention promise in the privacy policy is enforced by code
The policy states each period (30 days for location trails and sound, 7 days for "where are you?" requests, 180 days for security records, 14 days for backups). Each one is a line in the cleanup job or the feature itself, and the page's source says where, so the text can't quietly drift from what the server does.

### D34. Setup is a guide, not a gate
Nothing is forced: every step can be skipped and "Skip setup" leaves at once, because a woman installing SafeMate in a hurry must be able to reach the SOS button. The same checks stay on Home as the Safety check, so skipping costs nothing.

### D35. Helpers' locations: theirs to share, hers to see, gone when it ends
The person coming to help chooses to share (a button, not automatic), because they are not the one in danger and owe the app nothing. Only she sees it, as a distance rather than a map, which is all she needs to know and all that should be kept; "I can't come" and the end of the alert delete it.

### D36. Recovery code instead of a security question or e-mail
With SMS off, the account needs another way back. Security questions are guessable by exactly the people she may need protection from, and many users have no e-mail they check. A random one-time code on paper is the simplest thing that is hard to guess: about 78 bits, no easily confused letters, stored only as an argon2id hash, made only with the password, and covered by the same lockout as passwords.

### D37. On a laptop the server makes its own backups
The free launch runs on a laptop without Docker, so the Docker backup service doesn't run there. The server already has a job queue that survives restarts, so a daily `pg_dump` is one more job: due a day after the newest file (or a minute after start if the laptop was off), retried in an hour if it fails, and its result shown on the admin page. The password goes to `pg_dump` in the environment, never on the command line. Docker turns it off with `BACKUP_DIR=""` so there are not two.

### D38. The admin page counts, it doesn't look
The people who run SafeMate need to know whether it works (are alerts answered, how fast, is the server healthy), not who did what. So the page has numbers only, no names, phone numbers, notes or locations, and for anyone not in `ADMIN_PHONES` the API answers "not found", as if it didn't exist.

### D39. Error reports are scrubbed twice and grouped
A report is useless if it is noisy and harmful if it carries personal data. The phone removes long digit runs (phone numbers), the secret part of contact links and query strings before sending; the server does it again, because the phone can't be trusted to. Reports are grouped by kind and message with a count, capped at 500 kinds and 30 days, and a page load sends at most 5.

### D40. Deleting from history is real, except when it must not be
She may need history gone before someone checks her phone, so a delete with her PIN or password removes the alert and everything with it. Two cases only hide it from her: a silent alert that is still running (deleting it must not stop the help), and a delete confirmed with the duress PIN (someone is making her do it, so the record stays for later).

### D41. The SOS shortcut counts down instead of asking for a hold
On the app icon's long-press menu she has already made two deliberate moves, and a hold may be more than she can manage then. So the shortcut skips the hold but shows a 5-second countdown with a large Cancel, which keeps D8's protection against mistakes without the delay of finding and holding the button.

### D42. Names are sealed as text and opened by the database client
Encrypting names like phone numbers (D17) would have meant changing every one of about seventy queries that read a name, and one missed reader shows gibberish or leaks a plain copy. Instead a sealed name stays text ("enc1:" + AES-256-GCM, associated data "name"), so SQL can still copy it between tables without the key, and the database client opens every sealed value in every result. Writing is the only thing each feature must get right, and a test (plus the browser test) fails if any name or note is ever stored in plain text. Names are not searched or sorted in SQL; the one list that was sorted by name is sorted after reading.

### D43. The contact confirms their own number
Without an SMS gateway SafeMate can't prove a number is real, but the person the link reached can say whether the number she saved is theirs. A wrong number is the failure that only shows in an emergency (the SMS goes nowhere), so a "No" tells her at once. The number is shown partly hidden, because invite links get forwarded.

### D44. Photos are shrunk on the phone and sent one by one
In an alert the network is often slow and the phone may be taken any moment. So each photo is shrunk on the phone (longest side 1600 px, JPEG) to a few hundred KB and uploaded the moment it is taken; nothing waits to be sent in a batch. They are sealed like sound clips (AES-256-GCM, bound to the alert and the photo), at most 3 MB and 20 per alert, shown to her people only while the alert is on, and deleted 30 days after it ends.

### D45. The police report is a printable page, not a PDF made on the server
A PDF library on the server would add weight and one more thing that handles her data. The browser already prints any page to PDF, in Bangla too, with the fonts the app already has. So the report is a plain page made for paper (times in Bangladesh time, no buttons), and "Save as PDF" is the phone's own print dialog.

### D46. The number plate photo moves into the alert
A trip forgets its note and location when it ends (D22), and the plate photo is forgotten with it. But if she doesn't check in, that photo is exactly the evidence her people and the police need, so it is copied into the alert's photos (sealed again with the alert's key binding) in the same transaction that ends the trip. The vehicle number goes into the alert messages and the trip record of the alert.

### D47. The daily check-in is off by default and asks, it doesn't nag
A question every night is a burden many won't want, so it is off until she turns it on, and "Not today" skips one day. The server keeps the time (like a safe trip), so a phone that is off still leads to an alert. Answers are one tap on the notification itself: the buttons post to a signed link, so the app doesn't open and an expired login doesn't matter. "30 min later" works twice. The one case where no answer does not alert: when the question reached none of her phones (notifications turned off), because then silence means nothing and a false alarm would teach her people to ignore SafeMate.

### D48. The guides are part of the app, short, and say where they come from
Advice is needed exactly when the internet may not be, so the guides are built into the app (offline) instead of fetched. Each is a few numbered steps with one-tap calls, not an article. Facts were checked in November 2026 against public sources: Police Cyber Support for Women (police.gov.bd, hotline 01320000888), One-Stop Crisis Centres at government medical college hospitals and the 72-hour window for emergency medicines (GOV.UK guidance for survivors in Bangladesh), the High Court order that police must record rape complaints and that a complaint can go directly to the Nari-o-Shishu tribunal (Daily Star reports), and protection orders under the Domestic Violence (Prevention and Protection) Act 2010 (the Act). They are general information, not legal advice, and point to 16430 for a person's own case.

### D49. The team's brand design, with the big SOS kept
In November 2026 the team chose a new logo (a shield with a woman's profile and a location heart) and a palette: primary #6C3CE9, accent #B99AFF, background #F8F6FF, text #211A32, emergency #DC3545. The app follows it: light screens, white cards, violet pill buttons, lavender icon circles, a violet welcome screen, and a red alert screen. Two things from the mockups were not copied. The SOS stays a large hold-to-send button on Home instead of a small tile, because in danger it must be found without looking (P1). And the Safety Score, "safe route" and support chat were left out: a safety score needs real crime data SafeMate doesn't have, and a wrong one would make women trust an unsafe road; a chat needs people answering day and night. (Later: a safety score of her own setup, not of places, D51, and messages with her own people, D52.) The logo's see-through gaps draw the face, so the shield sits on white (app icons) or is used as an all-white shape on violet (welcome screen, notification badge). Icons are made from `tools/brand/` by `node tools/make-icons.mjs`.

### D50. The colour system, with deep purple tops
The team's colour document (docs/COLOURS.md) is the source: every colour is a theme variable in `apps/web/src/styles.css` (primary #6C3CE9, lavender #B99AFF and #EDE5FF, background #F8F6FF, text #211A32 / #393246 / #716A80 / #A49CAF, border #E8E2F0, emergency #DC3545, success #159B65, warning #F2A900, info #3182CE), and components use the variables, not hex codes. Buttons have 12px corners; outline buttons are see-through with a purple edge; the bottom menu marks the open page with #F1EBFF. Gradients only where the document allows: the brand gradient on the welcome screen and the trip card, the emergency gradient on an alert, and a deep purple (#210E50, from the team's reference board) at the top of Home and every page, chosen over a light top because the red SOS stands out more on it. Success text uses #137A4E so it stays readable on white. English headings use Manrope (free, close to RF Dewi, which is paid and has no Bangla); Bangla stays in Hind Siliguri. The SOS red is a little deeper than #DC3545 inside the button so it reads as "emergency" against purple.

### D51. No sample people in the app, a quieter SOS, and an honest safety score
Input fields show no sample phone numbers, names or e-mail addresses, and error messages describe the format instead ("11 digits, starting with 01"): a sample number belongs to a real person somewhere, and a sample name can be copied by mistake. Around the SOS only the soft rings and her people's initials stay; the stitch ring appears only while she holds, as the countdown. The "safety check" became a **safety score** out of 100, weighted by how much each piece matters for an alert to reach someone (people 20, their notifications 20, location 15, her notifications 15, a recent test 15, PIN 10, installed 5). It measures her setup, never how safe a place is, and she can hide it from Home in Settings.

### D52. Messages: one small thread per alert or trip, one tap first
While an alert or a safe trip is on, she and her people share one thread (on her alert screen, on the trip card, on their watch or follow page). Four ready answers come first ("Call me", "I can't talk"; for her people "Calling you now", "Where exactly are you?"), because typing is hard in a bad moment; a short note (300 characters) can be typed too. Her messages notify her people; theirs notify her. Text and names are sealed like names (D42), re-sealed on key rotation, kept 30 days after an alert (trip messages go when the trip ends). During a duress alert the thread is closed on both sides: her phone must show nothing, and a reply must not reach it. There is no chat with SafeMate staff: nobody would be there to answer at 3 a.m.

### D53. Safe places: OpenStreetMap near her, with Google Maps as the way out
Police stations, hospitals and pharmacies come from the same Overpass lookup as the watch page (D31), with her position rounded to about 1 km on the server and cached, so the place she is in is never sent anywhere exact. Google Maps would know more places, but its Places API is paid per request and would send her location to Google from our server; instead every page has Google Maps search buttons she can tap herself. Distances are straight-line and the page says so, and that some places may be missing or closed.

### D54. Safer ride is a safe trip with the steps pre-filled
"Safer ride" is not a new system: it is the safe trip (D22) with the camera opened by the same tap, ride chips instead of a typed note, 15 minutes to 1 hour, and her first-round people already ticked as followers. One code path means the reminder, the alert, the duress PIN and the plate photo going into the alert all behave exactly as on a safe trip.

### D55. Sharing her location is a trip that just ends
Live location sharing reuses trips with `kind = 'share'`: same follow links, same map, same messages, same "one at a time" rule. The difference is that nothing is checked: there is no reminder and no alert, only a `share_end` job that ends it at its time (`expired`). Her people are told when it starts, not when it ends (their page shows it), to avoid noise. Stopping early asks for her alert PIN if she has one, like ending a trip, so a person holding her phone can't quietly cut her people off, and the duress PIN still starts a silent alert. Like a trip, the location is sent only while SafeMate is open on her phone; the card says so.

### D56. The feed: anonymous, read before it is shown, comments open, reports close them
Many women think harassment happens only to them, so the team added a feed of real stories (November 2026, for the real product). The risks are the person who writes (recognised by a partner or the harasser), the person written about (a wrong photo or name can ruin an innocent person, or lead to violence), and the comments (victim-blaming). So: posts are anonymous to everyone, the admin included (the server keeps the writer only so she can delete it and be told it was reviewed, with a notification that doesn't say what about); every post is read by an admin before others see it; phone numbers are refused in posts and comments (Bangla digits too); a photo is of the place, the admin turns down faces, and the phone redraws it so its GPS data never leaves (if it can't, the photo is not sent). Comments appear at once, as the team chose, and three reports from different people hide a post or comment until the admin restores or deletes it. Text is sealed like names and the photo like alert photos. The feed took History's place in the bottom menu; History is the first row in Settings. Revisit if the admin can't keep up: more reviewers, or a short delay on comments.

### D57. "I've arrived" is one tap, with three seconds to take it back
Telling family "I'm home" is the most common safety message there is, and it should not need a trip to be started. The first tap asks who to tell (her first-round people ticked) and remembers them on her account; after that one tap tells them by notification, and anyone without notifications gets an SMS button that opens her own messaging app (no gateway, no cost). A wrong "she is safe" is not harmless, so every one-tap send waits 3 seconds with Undo. Nothing about the message is stored, and the route allows 5 sends per 10 minutes.

### D58. Shake to send SOS only while the app is open, off until she turns it on
A web app gets motion data only while it is on the screen, so the setting says exactly that. It is kept per phone (like quick exit, D32), asks for motion access when she turns it on (iPhone needs that tap; Chrome's own answer "prompt" is treated as allowed, only "denied" as no), and needs four hard jolts (15 m/s² beyond gravity) within 1.5 seconds, which walking or running does not reach. A shake opens the same 5-second countdown as the SOS shortcut, so a false shake costs one tap on Cancel, and the offline SMS fallback works the same way.
