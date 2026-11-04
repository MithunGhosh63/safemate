// SafeMate Guard: hardware pins and timings. Personal settings live in secrets.h.
#pragma once

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Missing secrets.h: copy secrets.example.h to secrets.h and fill in WiFi, server and device details (see README.md)."
#endif

#define SM_FIRMWARE_VERSION "0.1.0"
#define SM_API_PREFIX "/api/device/v1"

// ---- Pins (group brief, section 5) --------------------------------------------
#define PIN_I2C_SDA 21      // MPU6050 (and optional OLED / MAX30102)
#define PIN_I2C_SCL 22
#define PIN_IMU_INT 32      // MPU6050 INT (for wake-from-sleep, later)
#define PIN_GPS_RX 16       // ESP32 RX  <- GPS TX   (UART2)
#define PIN_GPS_TX 17       // ESP32 TX  -> GPS RX
#define PIN_SIM_RX 26       // ESP32 RX  <- SIM800L TXD (UART1)
#define PIN_SIM_TX 27       // ESP32 TX  -> SIM800L RXD (through a voltage divider)
#define PIN_SIM_RST 4       // SIM800L RST (LOW = reset)
#define PIN_BTN_SOS 33      // to GND, internal pull-up
#define PIN_BTN_CANCEL 14   // to GND, internal pull-up
#define PIN_MOTOR 18        // vibration motor through an NPN transistor
#define PIN_BUZZER 19
#define PIN_LED 2           // on-board LED
#define PIN_BATTERY 34      // 100k/100k divider: reads half the battery voltage
#define BATTERY_DIVIDER 2.0f

// ---- Behaviour -------------------------------------------------------------------
#define SM_PREALERT_SEC 15            // motion warning: time to cancel before the alert goes out
#define SM_PREALERT_BEEP 0            // 1 = also beep during the motion warning (helps if she can't move)
#define SM_POLL_MS 5000               // ask the server for news during an alert
#define SM_LOCATION_EVERY_MS 30000    // send location during an alert
#define SM_HEARTBEAT_MIN 10           // check in (and refresh contacts) when idle
#define SM_TEST_AUTO_END_MIN 3        // a test alert ends by itself
#define SM_DEFAULT_PER_ROUND 2        // used until the first heartbeat brings her settings
#define SM_DEFAULT_ESCALATE_SEC 120
#define SM_GPS_MAX_AGE_MS 15000       // older fixes are not used
#define SM_GPS_WAIT_MS 5000           // at most this long to wait for a fix before the first SMS
