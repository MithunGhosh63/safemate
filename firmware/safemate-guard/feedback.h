#pragma once
// Vibration motor, LED and buzzer patterns. Non-blocking: call update() every loop.
// In silent mode (after the secret cancel) nothing moves, lights up or beeps.
#include <stdint.h>

enum class Pattern : uint8_t {
  Boot,        // short-short: ready
  Accepted,    // one long buzz: alert sent
  Cancelled,   // one short buzz: also used for the secret cancel, so both feel the same
  PreAlert,    // pulse every second during the 15 s motion warning
  HelpComing,  // long-long: someone is coming
  Test,        // short-short-short
  Error,       // three quick: no contacts / no server / setup problem
  Holding,     // tiny tick while a button is held, so she knows it is counting
};

namespace feedback {
void begin();
void play(Pattern p);
void stop();
void update(uint32_t now);
void setSilent(bool silent);
bool silent();
// Steady LED state when no pattern is running (alert: short blink every 3 s).
void setAlertBlink(bool on);
}  // namespace feedback
