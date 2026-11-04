#include "battery.h"

namespace sm {

int batteryPercent(float v) {
  // Typical 18650 discharge curve (light load).
  static const float kV[] = {3.30f, 3.50f, 3.60f, 3.70f, 3.75f, 3.80f, 3.85f, 3.95f, 4.05f, 4.15f, 4.20f};
  static const int kP[] = {0, 5, 10, 20, 30, 40, 50, 65, 80, 95, 100};
  const int n = sizeof(kV) / sizeof(kV[0]);
  if (v <= kV[0]) return 0;
  if (v >= kV[n - 1]) return 100;
  for (int i = 1; i < n; ++i) {
    if (v <= kV[i]) {
      float t = (v - kV[i - 1]) / (kV[i] - kV[i - 1]);
      return (int)(kP[i - 1] + t * (kP[i] - kP[i - 1]) + 0.5f);
    }
  }
  return 100;
}

}  // namespace sm
