#include "imu.h"

#include <Arduino.h>
#include <Wire.h>

#include "config.h"

namespace imu {
namespace {
constexpr uint8_t kAddr = 0x68;  // AD0 to GND (0x69 if AD0 is high)
bool present = false;

bool write(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(kAddr);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}
}  // namespace

bool begin() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  present = write(0x6B, 0x00)      // PWR_MGMT_1: wake up
            && write(0x1A, 0x03)   // CONFIG: low-pass filter ~44 Hz
            && write(0x19, 19)     // SMPLRT_DIV: 1 kHz / (1 + 19) = 50 Hz
            && write(0x1B, 0x08)   // GYRO_CONFIG: +-500 deg/s
            && write(0x1C, 0x10);  // ACCEL_CONFIG: +-8 g (a fall impact can pass 4 g)
  return present;
}

bool read(ImuSample& s) {
  if (!present) return false;
  Wire.beginTransmission(kAddr);
  Wire.write(0x3B);  // ACCEL_XOUT_H, then temperature and gyro: 14 bytes
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(kAddr, (uint8_t)14) != 14) return false;
  int16_t v[7];
  for (int i = 0; i < 7; ++i) v[i] = (int16_t)((Wire.read() << 8) | Wire.read());
  s.ax = v[0] / 4096.0f;
  s.ay = v[1] / 4096.0f;
  s.az = v[2] / 4096.0f;
  s.gx = v[4] / 65.5f;
  s.gy = v[5] / 65.5f;
  s.gz = v[6] / 65.5f;
  return true;
}

bool ok() { return present; }

}  // namespace imu
