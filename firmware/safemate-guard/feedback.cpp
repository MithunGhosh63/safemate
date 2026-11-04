#include "feedback.h"

#include <Arduino.h>

#include "config.h"

namespace feedback {
namespace {
struct Step {
  uint16_t ms;
  bool on;
};
// Patterns as on/off steps for the motor (the LED follows the motor).
const Step kBoot[] = {{80, true}, {120, false}, {80, true}};
const Step kAccepted[] = {{700, true}};
const Step kCancelled[] = {{150, true}};
const Step kPreAlert[] = {{250, true}, {750, false}};
const Step kHelp[] = {{500, true}, {300, false}, {500, true}};
const Step kTest[] = {{100, true}, {120, false}, {100, true}, {120, false}, {100, true}};
const Step kError[] = {{60, true}, {80, false}, {60, true}, {80, false}, {60, true}};
const Step kHolding[] = {{25, true}};

const Step* steps = nullptr;
uint8_t count = 0, index = 0;
uint8_t repeats = 0;  // PreAlert repeats
uint32_t stepStart = 0;
bool isSilent = false;
bool alertBlink = false;
bool buzz = false;

void out(bool on) {
  digitalWrite(PIN_MOTOR, on ? HIGH : LOW);
  digitalWrite(PIN_LED, on ? HIGH : LOW);
  digitalWrite(PIN_BUZZER, (on && buzz) ? HIGH : LOW);
}
}  // namespace

void begin() {
  pinMode(PIN_MOTOR, OUTPUT);
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  out(false);
}

void play(Pattern p) {
  if (isSilent) return;
  buzz = false;
  repeats = 0;
  switch (p) {
    case Pattern::Boot: steps = kBoot; count = 3; break;
    case Pattern::Accepted: steps = kAccepted; count = 1; break;
    case Pattern::Cancelled: steps = kCancelled; count = 1; break;
    case Pattern::PreAlert: steps = kPreAlert; count = 2; repeats = 255; buzz = SM_PREALERT_BEEP; break;
    case Pattern::HelpComing: steps = kHelp; count = 3; break;
    case Pattern::Test: steps = kTest; count = 5; break;
    case Pattern::Error: steps = kError; count = 5; break;
    case Pattern::Holding: steps = kHolding; count = 1; break;
  }
  index = 0;
  stepStart = millis();
  out(steps[0].on);
}

void stop() {
  steps = nullptr;
  out(false);
}

void update(uint32_t now) {
  if (isSilent) {
    out(false);
    return;
  }
  if (steps) {
    if (now - stepStart >= steps[index].ms) {
      index++;
      stepStart = now;
      if (index >= count) {
        if (repeats) {
          if (repeats != 255) repeats--;
          index = 0;
        } else {
          steps = nullptr;
          out(false);
          return;
        }
      }
      out(steps[index].on);
    }
    return;
  }
  // Idle LED: during an alert a 60 ms blink every 3 s shows it is working.
  digitalWrite(PIN_LED, (alertBlink && now % 3000 < 60) ? HIGH : LOW);
}

void setSilent(bool s) {
  isSilent = s;
  if (s) stop();
}
bool silent() { return isSilent; }
void setAlertBlink(bool on) { alertBlink = on; }

}  // namespace feedback
