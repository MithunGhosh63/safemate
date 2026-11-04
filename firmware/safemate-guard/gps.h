#pragma once
// NEO-6M GPS on UART2 (TinyGPSPlus parses the NMEA sentences).
#include <stdint.h>

#include "src/core/locbuf.h"
#include "src/core/sms_text.h"

namespace gps {
void begin();
void update();                      // call every loop: reads waiting characters
sm::GeoPoint fix();                 // valid only if fresh (SM_GPS_MAX_AGE_MS)
bool fixPoint(sm::LocPoint& out);   // fix + Unix time, for uploads
uint32_t charsSeen();               // 0 = wiring problem (nothing arrives)
int satellites();
}  // namespace gps
