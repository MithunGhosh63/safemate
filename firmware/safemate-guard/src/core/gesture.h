#pragma once
// Turns the two buttons into gestures. Pure logic: feed it the raw button states and the time.
//
//   SOS held 3 s ................................ SosHold       (start an alert)
//   SOS + Cancel held together 3 s .............. TestHold      (test alert)
//   Cancel held 2 s ............................. CancelShort   (cancel the 15 s motion warning)
//   Cancel held 5 s ............................. CancelHold    ("I'm safe")
//   Cancel tap, tap, then held 5 s .............. SecretCancel  (looks like CancelHold; alert keeps going)
#include <stdint.h>

namespace sm {

enum class Gesture : uint8_t { None, SosHold, TestHold, CancelShort, CancelHold, SecretCancel };

struct GestureConfig {
  uint32_t debounceMs = 30;
  uint32_t sosHoldMs = 3000;
  uint32_t testHoldMs = 3000;
  uint32_t cancelShortMs = 2000;
  uint32_t cancelHoldMs = 5000;
  uint32_t tapMaxMs = 600;     // a press shorter than this is a tap
  uint32_t tapWindowMs = 3000; // first tap to start of the hold
};

class Gestures {
 public:
  explicit Gestures(const GestureConfig& c = GestureConfig()) : cfg_(c) {}

  // Call often (every loop). `sosDown` / `cancelDown`: true while the button is pressed.
  Gesture update(uint32_t now, bool sosDown, bool cancelDown);

  bool sosPressed() const { return sos_.state; }
  bool cancelPressed() const { return cancel_.state; }
  // How long Cancel has been held right now (0 if released): for feedback while holding.
  uint32_t cancelHeldMs(uint32_t now) const { return cancel_.state ? now - cancel_.pressStart : 0; }

 private:
  struct Button {
    bool state = false;     // debounced
    bool raw = false;
    uint32_t rawSince = 0;
    uint32_t since = 0;     // when the debounced state last changed
    uint32_t pressStart = 0;  // start of the current / last press
    bool consumed = false;  // this press already produced a gesture
    bool firedShort = false;
  };
  // Returns true when the debounced state changed.
  bool debounce(Button& b, bool raw, uint32_t now);

  GestureConfig cfg_;
  Button sos_, cancel_;
  uint32_t bothSince_ = 0;
  bool bothActive_ = false;
  uint32_t taps_[2] = {0, 0};  // start times of the last two taps (older first)
  uint8_t tapCount_ = 0;
  bool secretArmed_ = false;   // decided when the current Cancel press started
};

}  // namespace sm
