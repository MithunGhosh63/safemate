#include "escalation.h"

namespace sm {

void OfflineEscalation::start(uint32_t now, int contactCount, int perRound, uint32_t everyMs) {
  active_ = true;
  count_ = contactCount;
  perRound_ = perRound < 1 ? 1 : perRound;
  every_ = everyMs < 30000 ? 30000 : everyMs;
  next_ = 0;
  last_ = now;
  firstDone_ = false;
}

int OfflineEscalation::due(uint32_t now) const {
  if (!active_ || next_ >= count_) return 0;
  if (firstDone_ && now - last_ < every_) return 0;
  const int left = count_ - next_;
  return left < perRound_ ? left : perRound_;
}

void OfflineEscalation::sent(uint32_t now, int n) {
  next_ += n;
  last_ = now;
  firstDone_ = true;
}

}  // namespace sm
