#pragma once
// MPU6050 over I2C, read directly (no library needed).
#include <stdint.h>

struct ImuSample {
  float ax, ay, az;  // g
  float gx, gy, gz;  // degrees per second
};

namespace imu {
bool begin();             // false if no MPU6050 answers
bool read(ImuSample& s);  // false on an I2C error
bool ok();
}  // namespace imu
