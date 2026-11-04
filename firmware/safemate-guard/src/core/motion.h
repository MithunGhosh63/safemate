#pragma once
// First version of the motion rules (MPU6050 accelerometer, about 50 samples per second).
// The Sensing & ML role tunes these numbers with recorded data, or replaces this class with a
// small trained model that returns the same events. Record data with RECORD mode (see README).
#include <stdint.h>

namespace sm {

enum class Motion : uint8_t { None, Fall, Struggle };

struct MotionConfig {
  // Fall = free fall (almost 0 g) for a moment, then a hard impact soon after.
  float freeFallG = 0.45f;
  uint32_t freeFallMinMs = 60;
  float impactG = 2.5f;
  uint32_t impactWindowMs = 1000;
  // Struggle / snatch = many hard jolts in a short time, at irregular intervals
  // (running and walking are just as hard but very regular, so they don't count).
  float joltG = 2.3f;
  uint8_t joltCount = 8;
  uint32_t joltWindowMs = 3000;
  float minIrregularity = 0.30f;  // coefficient of variation of the gaps between jolts
  // No new event for a while after one.
  uint32_t cooldownMs = 20000;
};

class MotionDetector {
 public:
  explicit MotionDetector(const MotionConfig& c = MotionConfig()) : cfg_(c) {}

  // ax, ay, az in g. Returns an event at most once per cooldown.
  Motion update(uint32_t ms, float ax, float ay, float az);

  // Total acceleration in g (1.0 at rest).
  static float magnitude(float ax, float ay, float az);
  const MotionConfig& config() const { return cfg_; }

 private:
  Motion fire(uint32_t ms, Motion m);

  static constexpr int kMaxJolts = 24;
  MotionConfig cfg_;
  bool inFreeFall_ = false;
  uint32_t freeFallStart_ = 0;
  uint32_t impactUntil_ = 0;
  bool aboveJolt_ = false;
  uint32_t jolts_[kMaxJolts] = {};
  int joltN_ = 0;
  uint32_t lastEvent_ = 0;
  bool hadEvent_ = false;
};

}  // namespace sm
