/*
 * SafeMate Guard — ESP32 firmware
 *
 * A wearable SOS button for the SafeMate platform: hold SOS for 3 seconds (or fall / struggle)
 * and the people she trusts get an SMS from the device's own SIM, and, when the device has
 * internet, her live location and an "I'm coming" button through the SafeMate app.
 *
 * Board: "ESP32 Dev Module" (Arduino core for ESP32, 3.x)
 * Libraries: TinyGPSPlus (Mikal Hart), ArduinoJson 7 (Benoit Blanchon)
 * Before uploading: copy secrets.example.h to secrets.h and fill it in. Full guide: README.md
 *
 * Serial Monitor at 115200 baud. Type "help" for lab commands (simulate buttons, falls, status).
 * Hold Cancel while powering on to start RECORD mode (motion data for training, see README).
 */
#include <Arduino.h>

#include "config.h"
#include "feedback.h"
#include "gps.h"
#include "guard.h"
#include "imu.h"
#include "modem.h"
#include "net.h"
#include "power.h"
#include "store.h"

static bool recordMode = false;

// RECORD mode: prints motion data as CSV for the Sensing & ML role (Edge Impulse, Python, Excel).
// Press SOS to change the label: 0 = normal, 1 = fall, 2 = struggle, 3 = running/other.
static void recordLoop() {
  static uint32_t last = 0, lastPress = 0;
  static int label = 0;
  static bool wasDown = false;
  const uint32_t now = millis();
  const bool down = digitalRead(PIN_BTN_SOS) == LOW;
  if (down && !wasDown && now - lastPress > 300) {
    lastPress = now;
    label = (label + 1) % 4;
    feedback::play(label == 0 ? Pattern::Cancelled : Pattern::Test);
  }
  wasDown = down;
  if (now - last >= 20) {  // 50 Hz
    last = now;
    ImuSample s;
    if (imu::read(s)) Serial.printf("%lu,%.3f,%.3f,%.3f,%.1f,%.1f,%.1f,%d\n", (unsigned long)now, s.ax, s.ay, s.az, s.gx, s.gy, s.gz, label);
  }
  feedback::update(now);
}

static void printHelp() {
  Serial.println(
      "Commands:\n"
      "  status      everything the device knows\n"
      "  sos         same as holding SOS 3 s\n"
      "  test        same as holding SOS + Cancel 3 s (test alert)\n"
      "  cancel      same as holding Cancel 5 s (I'm safe)\n"
      "  secret      tap, tap, hold Cancel (secret cancel)\n"
      "  fall        pretend the sensor saw a fall (15 s warning)\n"
      "  struggle    pretend the sensor saw a struggle\n"
      "  heartbeat   check in with the server now (refreshes contacts)\n"
      "  sms <01XXXXXXXXX> <text>   send one SMS (tests the SIM800L)\n"
      "  at <command>               raw AT command to the SIM800L, e.g. at AT+CSQ");
}

static void console() {
  static String line;
  while (Serial.available()) {
    const char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (line.length() < 200) line += c;
      continue;
    }
    line.trim();
    if (line == "help" || line == "?") printHelp();
    else if (line == "status") guard::printStatus();
    else if (line == "sos") guard::simulateGesture(sm::Gesture::SosHold);
    else if (line == "test") guard::simulateGesture(sm::Gesture::TestHold);
    else if (line == "cancel") guard::simulateGesture(sm::Gesture::CancelHold);
    else if (line == "secret") guard::simulateGesture(sm::Gesture::SecretCancel);
    else if (line == "fall") guard::simulateMotion(sm::Motion::Fall);
    else if (line == "struggle") guard::simulateMotion(sm::Motion::Struggle);
    else if (line == "heartbeat") net::requestHeartbeat();
    else if (line.startsWith("sms ")) {
      const int sp = line.indexOf(' ', 4);
      char phone[sm::kPhoneLen];
      if (sp > 0 && sm::normalizeBdPhone(line.substring(4, sp).c_str(), phone)) {
        modem::sendSms(phone, line.substring(sp + 1).c_str());
        Serial.printf("queued SMS to %s\n", phone);
      } else {
        Serial.println("usage: sms 01711000011 hello");
      }
    } else if (line.startsWith("at ")) modem::passthrough(line.substring(3).c_str());
    else if (line.length()) Serial.println("unknown command, type help");
    line = "";
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.printf("\nSafeMate Guard %s\n", SM_FIRMWARE_VERSION);

  feedback::begin();
  pinMode(PIN_BTN_SOS, INPUT_PULLUP);
  pinMode(PIN_BTN_CANCEL, INPUT_PULLUP);
  const bool imuOk = imu::begin();

  delay(50);
  if (digitalRead(PIN_BTN_CANCEL) == LOW) {
    recordMode = true;
    Serial.println("# RECORD mode: ms,ax,ay,az,gx,gy,gz,label  (SOS changes the label; restart to leave)");
    if (!imuOk) Serial.println("# ERROR: motion sensor not found");
    return;
  }

  store::begin();
  power::begin();
  gps::begin();
  modem::begin();
  net::begin();
  guard::begin();

  bool problem = false;
  if (!imuOk) {
    Serial.println("[boot] motion sensor (MPU6050) not found: check SDA 21 / SCL 22. Falls won't be detected.");
    problem = true;
  }
  if (strncmp(SM_DEVICE_ID, "00000000", 8) == 0) {
    Serial.println("[boot] secrets.h still has the example device id: add this device in the app first.");
    problem = true;
  }
  if (store::get().contactCount == 0) Serial.println("[boot] no contacts saved yet: they arrive with the first heartbeat.");
  feedback::play(problem ? Pattern::Error : Pattern::Boot);
  Serial.println("Ready. Type \"help\" for commands.");
}

void loop() {
  if (recordMode) {
    recordLoop();
    return;
  }
  guard::loop();
  console();
  delay(2);
}
