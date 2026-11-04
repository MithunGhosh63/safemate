#include "power.h"

#include <Arduino.h>

#include "config.h"
#include "src/core/battery.h"

namespace power {

void begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_BATTERY, ADC_11db);  // up to ~3.1 V at the pin = 6.2 V battery
}

float volts() {
  uint32_t mv = 0;
  for (int i = 0; i < 16; ++i) mv += analogReadMilliVolts(PIN_BATTERY);
  return (mv / 16.0f) * BATTERY_DIVIDER / 1000.0f;
}

int percent() {
  const float v = volts();
  if (v < 2.5f) return -1;  // nothing connected (USB power during development)
  return sm::batteryPercent(v);
}

}  // namespace power
