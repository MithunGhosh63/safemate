#pragma once
// Talks to the SafeMate server in its own task (WiFi, HTTPS, signed requests: docs/DEVICE_API.md).
//
// The main loop never waits for the network. It only says what the server should know
// ("an alert started", "SMS sent to X", "she cancelled under pressure", "she is safe", new
// locations). This task keeps trying until each item is delivered, so nothing is lost when the
// internet comes and goes. News from the server (who to SMS, is help coming, was it ended in
// the app) is read with status().
#include <stdint.h>

#include "src/core/locbuf.h"
#include "src/core/phone.h"
#include "src/core/sms_text.h"
#include "store.h"

namespace net {

constexpr int kMaxTargets = 10;

struct Target {
  char name[40];
  char phone[sm::kPhoneLen];
  char url[160];
};

struct Status {
  bool wifi = false;            // connected to WiFi
  bool authError = false;       // server refused this device (wrong id/secret, revoked, clock)
  uint32_t lastOkMs = 0;        // millis() of the last successful server answer (0 = never)
  bool haveAlert = false;       // the server knows about the current alert
  char alertId[40] = "";
  bool resolved = false;        // ended on the server (e.g. from the app)
  bool duress = false;
  bool helpComing = false;
  char coming[64] = "";         // names, for the log
  int targetCount = 0;          // people the server wants this device to SMS now
  Target targets[kMaxTargets];
  uint32_t seq = 0;             // changes whenever the server answered about the alert
};

void begin();

// ---- main loop -> server (all non-blocking) ----
void startAlert(const char* trigger, const char* clientRef, const sm::GeoPoint& fix, int battery);
void addLocation(const sm::LocPoint& p);
void reportSmsSent(const char* phone);
void reportAck(const char* phone);
void reportDuress();
void reportResolve(bool mistake);
void sessionClosed();        // the alert is over on the device; finish reporting, then forget it
void requestHeartbeat();
void setBattery(int percent);

// ---- server -> main loop ----
Status status();
// New owner name / settings / contacts from a heartbeat. True once per heartbeat.
bool takeHeartbeat(store::Data& out);

}  // namespace net
