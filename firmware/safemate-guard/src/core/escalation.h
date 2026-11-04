#pragma once
// Who to text next when there is NO internet (with internet the server decides, via smsTargets).
// Same rule as the server: the first `perRound` people at once, then the next `perRound`
// every `everyMs` until someone replies OK.
#include <stdint.h>

namespace sm {

class OfflineEscalation {
 public:
  void start(uint32_t now, int contactCount, int perRound, uint32_t everyMs);
  void stop() { active_ = false; }
  // How many people, starting at index next(), should get an SMS now (0 = nobody).
  int due(uint32_t now) const;
  // Call after queueing those SMS.
  void sent(uint32_t now, int n);
  int next() const { return next_; }
  bool active() const { return active_; }

 private:
  bool active_ = false;
  int count_ = 0, perRound_ = 2, next_ = 0;
  uint32_t every_ = 120000, last_ = 0;
  bool firstDone_ = false;
};

}  // namespace sm
