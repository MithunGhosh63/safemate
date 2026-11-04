#pragma once
// The SafeMate Guard state machine (docs/DEVICE_API.md, section 4).
//
//   IDLE ──SOS held 3 s──────────────────────────────► ALERT
//     │  ──SOS + Cancel held 3 s─────────────────────► ALERT (test)
//     └──fall / struggle──► PRE-ALERT (15 s, buzzing)
//                              ├─ Cancel held 2 s ────► IDLE
//                              ├─ secret cancel ──────► SILENT (alert goes out quietly)
//                              └─ 15 s pass / SOS ────► ALERT
//   ALERT ──Cancel held 5 s──────────────────────────► IDLE  ("I'm safe")
//         ──tap, tap, hold Cancel 5 s────────────────► SILENT (looks cancelled, keeps going)
//   SILENT ──SOS held 3 s────────────────────────────► ALERT (loud again)
//   ALERT / SILENT ──ended in the app────────────────► IDLE
#include "src/core/gesture.h"
#include "src/core/motion.h"

namespace guard {
void begin();
void loop();

// Serial console (lab testing without pressing buttons)
void simulateGesture(sm::Gesture g);
void simulateMotion(sm::Motion m);
void printStatus();
}  // namespace guard
