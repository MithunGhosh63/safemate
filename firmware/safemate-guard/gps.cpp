#include "gps.h"

#include <Arduino.h>
#include <TinyGPSPlus.h>
#include <sys/time.h>
#include <time.h>

#include "config.h"

namespace gps {
namespace {
TinyGPSPlus parser;
HardwareSerial& port = Serial2;

// Without WiFi there is no internet time: take it from the satellites instead.
void syncClockFromGps() {
  if (time(nullptr) > 1700000000) return;
  if (!parser.date.isValid() || !parser.time.isValid() || parser.date.year() < 2024) return;
  struct tm t = {};
  t.tm_year = parser.date.year() - 1900;
  t.tm_mon = parser.date.month() - 1;
  t.tm_mday = parser.date.day();
  t.tm_hour = parser.time.hour();
  t.tm_min = parser.time.minute();
  t.tm_sec = parser.time.second();
  setenv("TZ", "UTC0", 1);
  tzset();
  struct timeval tv = {mktime(&t), 0};
  settimeofday(&tv, nullptr);
}
}  // namespace

void begin() { port.begin(9600, SERIAL_8N1, PIN_GPS_RX, PIN_GPS_TX); }

void update() {
  while (port.available()) parser.encode((char)port.read());
  syncClockFromGps();
}

sm::GeoPoint fix() {
  sm::GeoPoint p;
  if (parser.location.isValid() && parser.location.age() < SM_GPS_MAX_AGE_MS) {
    p.valid = true;
    p.lat = parser.location.lat();
    p.lng = parser.location.lng();
    // Rough accuracy from HDOP (NEO-6M: about 2.5 m x HDOP in open sky)
    p.accuracy = parser.hdop.isValid() ? (float)(parser.hdop.hdop() * 2.5) : 25.0f;
  }
  return p;
}

bool fixPoint(sm::LocPoint& out) {
  sm::GeoPoint p = fix();
  if (!p.valid) return false;
  out.lat = p.lat;
  out.lng = p.lng;
  out.accuracy = p.accuracy;
  time_t now = time(nullptr);
  out.epoch = now > 1700000000 ? (uint32_t)now : 0;
  return true;
}

uint32_t charsSeen() { return parser.charsProcessed(); }
int satellites() { return parser.satellites.isValid() ? (int)parser.satellites.value() : 0; }

}  // namespace gps
