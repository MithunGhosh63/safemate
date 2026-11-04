#include "locbuf.h"

namespace sm {

void LocationBuffer::push(const LocPoint& p) {
  if (n_ == kCap) {  // full: forget the oldest
    head_ = (head_ + 1) % kCap;
    n_--;
  }
  buf_[(head_ + n_) % kCap] = p;
  n_++;
}

int LocationBuffer::peek(LocPoint* out, int max) const {
  const int k = max < n_ ? max : n_;
  for (int i = 0; i < k; ++i) out[i] = buf_[(head_ + i) % kCap];
  return k;
}

void LocationBuffer::drop(int k) {
  if (k > n_) k = n_;
  head_ = (head_ + k) % kCap;
  n_ -= k;
}

}  // namespace sm
