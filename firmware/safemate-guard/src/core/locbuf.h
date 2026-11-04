#pragma once
// Location points waiting to be uploaded (kept while offline, oldest dropped when full).
#include <stdint.h>

namespace sm {

struct LocPoint {
  double lat, lng;
  float accuracy;
  uint32_t epoch;  // Unix seconds (0 = unknown)
};

class LocationBuffer {
 public:
  static constexpr int kCap = 60;
  void push(const LocPoint& p);
  int size() const { return n_; }
  // Copies up to `max` oldest points into out; returns how many.
  int peek(LocPoint* out, int max) const;
  void drop(int k);  // remove the k oldest
  void clear() { n_ = 0; head_ = 0; }

 private:
  LocPoint buf_[kCap] = {};
  int head_ = 0;  // index of the oldest
  int n_ = 0;
};

}  // namespace sm
