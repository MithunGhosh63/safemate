#include "motion.h"

#include <math.h>

namespace sm {

float MotionDetector::magnitude(float ax, float ay, float az) { return sqrtf(ax * ax + ay * ay + az * az); }

Motion MotionDetector::fire(uint32_t ms, Motion m) {
  lastEvent_ = ms;
  hadEvent_ = true;
  joltN_ = 0;
  impactUntil_ = 0;
  inFreeFall_ = false;
  return m;
}

Motion MotionDetector::update(uint32_t ms, float ax, float ay, float az) {
  const float g = magnitude(ax, ay, az);
  const bool cooling = hadEvent_ && ms - lastEvent_ < cfg_.cooldownMs;

  // --- fall: free fall long enough, then an impact within the window
  if (g < cfg_.freeFallG) {
    if (!inFreeFall_) {
      inFreeFall_ = true;
      freeFallStart_ = ms;
    }
  } else if (inFreeFall_) {
    inFreeFall_ = false;
    if (ms - freeFallStart_ >= cfg_.freeFallMinMs) impactUntil_ = ms + cfg_.impactWindowMs;
  }
  if (g > cfg_.impactG && impactUntil_ != 0 && (int32_t)(impactUntil_ - ms) >= 0) {
    impactUntil_ = 0;
    if (!cooling) return fire(ms, Motion::Fall);
  }

  // --- struggle: count rising edges above the jolt level inside the window
  if (g > cfg_.joltG && !aboveJolt_) {
    aboveJolt_ = true;
    if (joltN_ == kMaxJolts) {
      for (int i = 1; i < kMaxJolts; ++i) jolts_[i - 1] = jolts_[i];
      joltN_--;
    }
    jolts_[joltN_++] = ms;
  } else if (g < cfg_.joltG * 0.8f) {
    aboveJolt_ = false;  // a little hysteresis so one bump is not counted twice
  }
  int drop = 0;
  while (drop < joltN_ && ms - jolts_[drop] > cfg_.joltWindowMs) drop++;
  if (drop) {
    for (int i = drop; i < joltN_; ++i) jolts_[i - drop] = jolts_[i];
    joltN_ -= drop;
  }
  if (joltN_ >= cfg_.joltCount && !cooling) {
    // Regular rhythm (running, stairs) -> not a struggle.
    float mean = 0, var = 0;
    const int gaps = joltN_ - 1;
    for (int i = 1; i < joltN_; ++i) mean += (float)(jolts_[i] - jolts_[i - 1]);
    mean /= gaps;
    for (int i = 1; i < joltN_; ++i) {
      const float d = (float)(jolts_[i] - jolts_[i - 1]) - mean;
      var += d * d;
    }
    const float cv = mean > 0 ? sqrtf(var / gaps) / mean : 0;
    if (cv >= cfg_.minIrregularity) return fire(ms, Motion::Struggle);
  }
  return Motion::None;
}

}  // namespace sm
