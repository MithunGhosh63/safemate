#include "gesture.h"

namespace sm {

bool Gestures::debounce(Button& b, bool raw, uint32_t now) {
  if (raw != b.raw) {
    b.raw = raw;
    b.rawSince = now;
  }
  if (b.raw != b.state && now - b.rawSince >= cfg_.debounceMs) {
    b.state = b.raw;
    // The change really happened when the raw signal settled, not after the debounce delay.
    b.since = b.rawSince;
    if (b.state) b.pressStart = b.rawSince;
    return true;
  }
  return false;
}

Gesture Gestures::update(uint32_t now, bool sosRaw, bool cancelRaw) {
  const bool sosChanged = debounce(sos_, sosRaw, now);
  const bool cancelChanged = debounce(cancel_, cancelRaw, now);

  if (sosChanged && sos_.state) sos_.consumed = false;

  if (cancelChanged) {
    if (cancel_.state) {
      // A press starts: was it preceded by two quick taps?
      cancel_.consumed = false;
      cancel_.firedShort = false;
      secretArmed_ = tapCount_ >= 2 && cancel_.pressStart - taps_[0] <= cfg_.tapWindowMs;
    } else {
      // A press ended: remember it if it was a quick tap.
      const uint32_t held = cancel_.since - cancel_.pressStart;
      if (!cancel_.consumed && held < cfg_.tapMaxMs) {
        if (tapCount_ < 2) {
          taps_[tapCount_++] = cancel_.pressStart;
        } else {
          taps_[0] = taps_[1];
          taps_[1] = cancel_.pressStart;
        }
      } else {
        tapCount_ = 0;
      }
    }
  }

  // Both buttons together -> test alert. Takes priority and swallows both presses.
  const bool both = sos_.state && cancel_.state;
  if (both && !bothActive_) {
    bothActive_ = true;
    bothSince_ = now;
  } else if (!both) {
    bothActive_ = false;
  }
  if (bothActive_ && !sos_.consumed && !cancel_.consumed && now - bothSince_ >= cfg_.testHoldMs) {
    sos_.consumed = cancel_.consumed = true;
    tapCount_ = 0;
    secretArmed_ = false;
    return Gesture::TestHold;
  }

  if (sos_.state && !sos_.consumed && !cancel_.state && now - sos_.pressStart >= cfg_.sosHoldMs) {
    sos_.consumed = true;
    return Gesture::SosHold;
  }

  if (cancel_.state && !cancel_.consumed && !sos_.state) {
    const uint32_t held = now - cancel_.pressStart;
    if (held >= cfg_.cancelHoldMs) {
      cancel_.consumed = true;
      const bool secret = secretArmed_;
      secretArmed_ = false;
      tapCount_ = 0;
      return secret ? Gesture::SecretCancel : Gesture::CancelHold;
    }
    if (held >= cfg_.cancelShortMs && !cancel_.firedShort) {
      cancel_.firedShort = true;
      return Gesture::CancelShort;
    }
  }
  return Gesture::None;
}

}  // namespace sm
