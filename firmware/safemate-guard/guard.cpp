#include "guard.h"

#include <Arduino.h>
#include <string.h>

#include <string>
#include <vector>

#include "config.h"
#include "feedback.h"
#include "gps.h"
#include "imu.h"
#include "modem.h"
#include "net.h"
#include "power.h"
#include "src/core/escalation.h"
#include "src/core/sms_text.h"
#include "store.h"

namespace guard {
namespace {

enum class Mode : uint8_t { Idle, PreAlert, Alert, Silent };
const char* modeName(Mode m) {
  switch (m) {
    case Mode::Idle: return "idle";
    case Mode::PreAlert: return "motion warning";
    case Mode::Alert: return "ALERT";
    case Mode::Silent: return "SILENT alert (secret cancel)";
  }
  return "?";
}

// Everyone this alert has reached by SMS, and what they got.
struct Person {
  char name[40] = "";
  char phone[sm::kPhoneLen] = "";
  char url[160] = "";
  bool sos = false;         // first SMS
  bool sosHadLink = false;  // ... and it carried the live link
  bool linkSent = false;    // follow-up with the live link
  bool warned = false;      // secret-cancel warning
};

sm::Gestures gestures;
sm::MotionDetector motion;
sm::OfflineEscalation escalation;

Mode mode = Mode::Idle;
bool isTest = false;
uint32_t preAlertStart = 0, sessionStart = 0, firstSmsAt = 0;
uint32_t lastImu = 0, lastLoc = 0, lastBattery = 0, lastHoldTick = 0, silentAt = 0;
uint32_t netSeq = 0, lastStatusRead = 0;
bool helpTold = false;
int batteryPct = -1;
std::vector<Person> people;
std::string owner = "Your SafeMate contact";

// Name in SMS: her English-letter "name for SMS" from the app, else whatever of her name fits.
std::string smsLabel(const store::Data& d) { return sm::ownerLabel(d.smsName[0] ? d.smsName : d.ownerName); }

// ---------------------------------------------------------------------------

Person& person(const char* phone, const char* name) {
  for (Person& p : people)
    if (strcmp(p.phone, phone) == 0) return p;
  people.emplace_back();
  Person& p = people.back();
  strlcpy(p.phone, phone, sizeof(p.phone));
  strlcpy(p.name, name ? name : "", sizeof(p.name));
  return p;
}

// An SMS that is part of the alert: the server is told it was sent.
void alertSms(Person& p, const std::string& text) {
  if (!modem::sendSms(p.phone, text)) Serial.printf("[sms] queue full, could not text %s\n", p.phone);
  net::reportSmsSent(p.phone);
  Serial.printf("[sms] -> %s (%s): %s\n", p.name, p.phone, text.c_str());
}

bool serverInCharge() {
  const net::Status st = net::status();
  return st.haveAlert && st.lastOkMs && millis() - st.lastOkMs < 60000;
}

void tellHelpComing(const char* who) {
  if (helpTold) return;
  helpTold = true;
  escalation.stop();  // someone is coming: no more offline rounds
  Serial.printf("[guard] help is coming: %s\n", who);
  if (mode == Mode::Alert) feedback::play(Pattern::HelpComing);
}

// ---------------------------------------------------------------------------

void goSilent();

void startSession(const char* trigger, bool silent) {
  const store::Data& d = store::get();
  const uint32_t now = millis();
  isTest = strcmp(trigger, "test") == 0;
  sessionStart = now;
  people.clear();
  helpTold = false;
  netSeq = 0;
  lastLoc = 0;
  owner = smsLabel(d);

  const sm::GeoPoint fix = gps::fix();
  // Wait a few seconds for a GPS fix before the first SMS, but never longer.
  firstSmsAt = fix.valid ? now : now + SM_GPS_WAIT_MS;

  char ref[24];
  store::nextClientRef(ref, sizeof(ref));
  net::startAlert(trigger, ref, fix, batteryPct);

  // Tests reach the first people only and never spread further.
  const int count = isTest ? (d.contactCount < d.perRound ? d.contactCount : d.perRound) : d.contactCount;
  escalation.start(now, count, d.perRound, (uint32_t)d.escalateSec * 1000UL);

  mode = Mode::Alert;
  if (silent) {
    goSilent();  // same short buzz as a normal cancel, everyone warned, then dark
  } else {
    feedback::play(isTest ? Pattern::Test : Pattern::Accepted);
    feedback::setAlertBlink(true);
  }
  if (d.contactCount == 0) {
    Serial.println("[guard] no contacts saved on the device yet: only the server can reach people");
    if (!silent) feedback::play(Pattern::Error);
  }
  Serial.printf("[guard] %s started (%s), ref %s, %d contacts saved\n", isTest ? "TEST alert" : "alert", trigger, ref,
                d.contactCount);
}

void endSession(bool fromServer) {
  // Everyone who got an SMS hears that she is safe (people with notifications also get a push).
  if (!isTest) {
    for (Person& p : people)
      if (p.sos || p.warned) modem::sendSms(p.phone, sm::safeText(owner, false));
  }
  if (!fromServer) net::reportResolve(false);
  net::sessionClosed();
  escalation.stop();
  const bool wasSilent = mode == Mode::Silent;
  mode = Mode::Idle;
  feedback::setAlertBlink(false);
  feedback::setSilent(false);
  if (!wasSilent && !fromServer) feedback::play(Pattern::Cancelled);
  Serial.printf("[guard] alert ended%s\n", fromServer ? " (in the app)" : "");
}

// Secret cancel during an alert: looks like "I'm safe", but everyone is warned and it keeps going.
void goSilent() {
  const uint32_t now = millis();
  mode = Mode::Silent;
  feedback::setAlertBlink(false);
  feedback::play(Pattern::Cancelled);
  silentAt = now + 200;  // let the short buzz finish, then go dark
  net::reportDuress();
  // Warn everyone right away by SMS: the server may be slow or unreachable.
  const store::Data& d = store::get();
  const sm::GeoPoint fix = gps::fix();
  for (int i = 0; i < d.contactCount; ++i) {
    Person& p = person(d.contacts[i].phone, d.contacts[i].name);
    if (!p.warned) {
      alertSms(p, sm::warningText(owner, fix, p.url[0] ? p.url : nullptr));
      p.warned = true;
    }
  }
  escalation.stop();
  Serial.println("[guard] secret cancel: silent mode, everyone warned");
}

// ---------------------------------------------------------------------------

void handleGesture(sm::Gesture g) {
  switch (mode) {
    case Mode::Idle:
      if (g == sm::Gesture::SosHold) startSession("button", false);
      else if (g == sm::Gesture::TestHold) startSession("test", false);
      break;
    case Mode::PreAlert:
      if (g == sm::Gesture::CancelShort || g == sm::Gesture::CancelHold) {
        mode = Mode::Idle;
        feedback::stop();
        feedback::play(Pattern::Cancelled);
        Serial.println("[guard] motion warning cancelled");
      } else if (g == sm::Gesture::SecretCancel) {
        feedback::stop();
        startSession("motion", true);
      } else if (g == sm::Gesture::SosHold) {
        feedback::stop();
        startSession("button", false);
      }
      break;
    case Mode::Alert:
      if (g == sm::Gesture::CancelHold) endSession(false);
      else if (g == sm::Gesture::SecretCancel) goSilent();
      else if (g == sm::Gesture::SosHold) feedback::play(Pattern::Accepted);  // still on: reassure
      break;
    case Mode::Silent:
      if (g == sm::Gesture::SosHold) {  // she wants it loud again
        mode = Mode::Alert;
        feedback::setSilent(false);
        feedback::setAlertBlink(true);
        feedback::play(Pattern::Accepted);
        Serial.println("[guard] back to a normal alert");
      }
      // Cancel does nothing here: the device must look like it is already off.
      break;
  }
}

void handleMotion(sm::Motion m) {
  if (m == sm::Motion::None || mode != Mode::Idle) return;
  mode = Mode::PreAlert;
  preAlertStart = millis();
  feedback::play(Pattern::PreAlert);
  Serial.printf("[guard] %s detected: alert in %d s unless Cancel is held 2 s\n", m == sm::Motion::Fall ? "fall" : "struggle",
                SM_PREALERT_SEC);
}

// During an alert: SMS rounds, server news, replies, locations.
void sessionTick(uint32_t now) {
  const store::Data& d = store::get();
  const sm::GeoPoint fix = gps::fix();

  if (silentAt && (int32_t)(now - silentAt) >= 0) {
    silentAt = 0;
    if (mode == Mode::Silent) feedback::setSilent(true);
  }

  // 1. SMS rounds from the device's own list. The first round always goes out at once
  //    (no waiting for the internet); later rounds only while the server can't be reached.
  const int due = helpTold ? 0 : escalation.due(now);
  const bool firstRound = escalation.next() == 0;
  if (due && (firstRound ? (fix.valid || (int32_t)(now - firstSmsAt) >= 0) : !serverInCharge())) {
    for (int i = escalation.next(); i < escalation.next() + due && i < d.contactCount; ++i) {
      Person& p = person(d.contacts[i].phone, d.contacts[i].name);
      if (mode == Mode::Silent && !p.warned) {
        alertSms(p, sm::warningText(owner, fix, nullptr));
        p.warned = true;
      } else if (!p.sos) {
        alertSms(p, isTest ? sm::testText(owner, fix) : sm::sosText(owner, fix, nullptr));
        p.sos = true;
      }
    }
    escalation.sent(now, due);
  }

  // 2. News from the server (checked 4 times a second).
  if (now - lastStatusRead < 250) return;
  lastStatusRead = now;
  const net::Status st = net::status();
  if (st.seq != netSeq) {
    netSeq = st.seq;
    if (st.resolved) {
      endSession(true);
      return;
    }
    if (st.helpComing) tellHelpComing(st.coming);
    if (st.duress && mode == Mode::Alert) {  // the duress PIN was used in the app
      mode = Mode::Silent;
      feedback::setAlertBlink(false);
      feedback::setSilent(true);
      Serial.println("[guard] duress PIN used in the app: silent mode");
    }
    for (int i = 0; i < st.targetCount; ++i) {
      const net::Target& t = st.targets[i];
      Person& p = person(t.phone, t.name);
      if (t.url[0]) strlcpy(p.url, t.url, sizeof(p.url));
      if (st.duress) {
        if (!p.warned) {
          alertSms(p, sm::warningText(owner, fix, p.url[0] ? p.url : nullptr));
          p.warned = true;
        } else {
          net::reportSmsSent(p.phone);  // already warned from here
        }
      } else if (!p.sos) {
        alertSms(p, isTest ? sm::testText(owner, fix) : sm::sosText(owner, fix, p.url[0] ? p.url : nullptr));
        p.sos = true;
        p.sosHadLink = p.url[0] != '\0';
      } else if (!p.sosHadLink && !p.linkSent && p.url[0] && !isTest) {
        alertSms(p, sm::linkText(owner, p.url));  // got the offline SMS: now send the live link
        p.linkSent = true;
      } else {
        net::reportSmsSent(p.phone);
      }
    }
  }

  // 3. "OK" replies by SMS.
  char phone[sm::kPhoneLen];
  while (modem::takeAck(phone)) {
    net::reportAck(phone);
    const char* who = phone;
    for (int i = 0; i < d.contactCount; ++i)
      if (strcmp(d.contacts[i].phone, phone) == 0) who = d.contacts[i].name;
    tellHelpComing(who);
  }

  // 4. Location for the live map.
  if (!lastLoc || now - lastLoc >= SM_LOCATION_EVERY_MS) {
    sm::LocPoint p;
    if (gps::fixPoint(p)) {
      net::addLocation(p);
      lastLoc = now;
    }
  }

  // 5. A test ends by itself.
  if (isTest && now - sessionStart > SM_TEST_AUTO_END_MIN * 60000UL) endSession(false);
}

}  // namespace

// ---------------------------------------------------------------------------

void begin() {
  pinMode(PIN_BTN_SOS, INPUT_PULLUP);
  pinMode(PIN_BTN_CANCEL, INPUT_PULLUP);
  owner = smsLabel(store::get());
}

void loop() {
  const uint32_t now = millis();

  // Buttons (pressed = LOW with the internal pull-up)
  const bool sosDown = digitalRead(PIN_BTN_SOS) == LOW;
  const bool cancelDown = digitalRead(PIN_BTN_CANCEL) == LOW;
  const sm::Gesture g = gestures.update(now, sosDown, cancelDown);
  if (g != sm::Gesture::None) handleGesture(g);
  // A small tick each second while SOS is held in idle, so she feels it counting.
  if (mode == Mode::Idle && gestures.sosPressed() && !gestures.cancelPressed() && now - lastHoldTick >= 1000) {
    lastHoldTick = now;
    feedback::play(Pattern::Holding);
  }
  if (!gestures.sosPressed()) lastHoldTick = now;

  // Motion, 50 times a second
  if (now - lastImu >= 20) {
    lastImu = now;
    ImuSample s;
    if (imu::read(s)) handleMotion(motion.update(now, s.ax, s.ay, s.az));
  }

  gps::update();

  if (mode == Mode::PreAlert && now - preAlertStart >= SM_PREALERT_SEC * 1000UL) {
    feedback::stop();
    startSession("motion", false);
  }
  if (mode == Mode::Alert || mode == Mode::Silent) sessionTick(now);

  // New contacts / settings from the server
  store::Data d;
  if (net::takeHeartbeat(d)) {
    store::save(d);
    owner = smsLabel(d);
  }

  if (!lastBattery || now - lastBattery >= 60000) {
    lastBattery = now;
    batteryPct = power::percent();
    net::setBattery(batteryPct);
  }

  feedback::update(now);
}

void simulateGesture(sm::Gesture g) { handleGesture(g); }
void simulateMotion(sm::Motion m) { handleMotion(m); }

void printStatus() {
  const store::Data& d = store::get();
  const net::Status st = net::status();
  const sm::GeoPoint fix = gps::fix();
  Serial.println("---- SafeMate Guard ----");
  Serial.printf("mode: %s%s\n", modeName(mode), isTest && mode != Mode::Idle ? " (test)" : "");
  Serial.printf("owner: %s  (name in SMS: %s)\n", d.ownerName[0] ? d.ownerName : "(not yet: needs one heartbeat)",
                smsLabel(d).c_str());
  Serial.printf("contacts saved: %d, first round %d, next round every %d s\n", d.contactCount, d.perRound, d.escalateSec);
  for (int i = 0; i < d.contactCount; ++i) Serial.printf("  %d. %s %s\n", i + 1, d.contacts[i].name, d.contacts[i].phone);
  Serial.printf("wifi: %s, server: %s%s\n", st.wifi ? "connected" : "off",
                st.lastOkMs ? "ok" : "not reached yet", st.authError ? "  ** device refused: check id/secret/clock **" : "");
  if (st.haveAlert) Serial.printf("alert id: %s, help coming: %s %s\n", st.alertId, st.helpComing ? "yes" : "no", st.coming);
  Serial.printf("sim800l: %s, signal %d/31, SMS waiting %d\n", modem::ready() ? "ready" : "NOT ready", modem::signal(), modem::queued());
  Serial.printf("gps: %s", fix.valid ? "fix" : "no fix");
  if (fix.valid) Serial.printf(" %.5f,%.5f (~%.0f m)", fix.lat, fix.lng, fix.accuracy);
  Serial.printf(", %d satellites, %lu chars received%s\n", gps::satellites(), (unsigned long)gps::charsSeen(),
                gps::charsSeen() == 0 ? "  ** nothing from the GPS: check wiring **" : "");
  Serial.printf("motion sensor: %s\n", imu::ok() ? "ok" : "NOT found (check SDA/SCL)");
  Serial.printf("battery: %s", batteryPct < 0 ? "not connected / USB" : "");
  if (batteryPct >= 0) Serial.printf("%d%% (%.2f V)", batteryPct, power::volts());
  Serial.printf("\nfirmware %s, uptime %lu s\n", SM_FIRMWARE_VERSION, (unsigned long)(millis() / 1000));
}

}  // namespace guard
