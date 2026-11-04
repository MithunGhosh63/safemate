#include "modem.h"

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <string.h>

#include "config.h"
#include "src/core/phone.h"
#include "src/core/sms_parse.h"
#include "src/core/sms_text.h"

namespace modem {
namespace {
HardwareSerial& port = Serial1;

struct OutSms {
  char phone[sm::kPhoneLen];
  char text[330];
};
struct InAck {
  char phone[sm::kPhoneLen];
};
QueueHandle_t outQ = nullptr;
QueueHandle_t ackQ = nullptr;
QueueHandle_t rawQ = nullptr;  // console passthrough commands
volatile bool isReady = false;
volatile int rssi = 99;

// ---- line reading -------------------------------------------------------------
char line[200];
size_t lineLen = 0;
bool expectBodyFor = false;  // the next line is the text of an incoming SMS
char bodySender[sm::kPhoneLen];

void handleLine(const char* l) {
  if (expectBodyFor) {
    expectBodyFor = false;
    if (sm::isAckReply(l)) {
      InAck a;
      strlcpy(a.phone, bodySender, sizeof(a.phone));
      xQueueSend(ackQ, &a, 0);
      Serial.printf("[sms] reply from %s: \"%s\" -> coming\n", bodySender, l);
    } else {
      Serial.printf("[sms] reply from %s ignored: \"%s\"\n", bodySender, l);
    }
    return;
  }
  if (strncmp(l, "+CMT:", 5) == 0) {
    expectBodyFor = sm::parseCmtSender(l, bodySender);
    return;
  }
  if (strncmp(l, "+CSQ:", 5) == 0) rssi = atoi(l + 6);
}

// Reads what the modem says. Returns true as soon as a line contains `want` (or '>' prompt).
bool pump(const char* want, uint32_t timeoutMs, bool prompt = false) {
  const uint32_t start = millis();
  do {
    while (port.available()) {
      const char c = (char)port.read();
      if (prompt && c == '>') return true;
      if (c == '\r') continue;
      if (c == '\n') {
        line[lineLen] = '\0';
        if (lineLen) {
          handleLine(line);
          if (want && strstr(line, want)) {
            lineLen = 0;
            return true;
          }
          if (want && (strstr(line, "ERROR"))) {
            lineLen = 0;
            return false;
          }
        }
        lineLen = 0;
      } else if (lineLen < sizeof(line) - 1) {
        line[lineLen++] = c;
      }
    }
    if (!want && !prompt) return false;
    vTaskDelay(pdMS_TO_TICKS(10));
  } while (millis() - start < timeoutMs);
  return false;
}

bool at(const char* cmd, const char* want = "OK", uint32_t timeoutMs = 2000) {
  port.print(cmd);
  port.print("\r");
  return pump(want, timeoutMs);
}

void hardReset() {
  digitalWrite(PIN_SIM_RST, LOW);
  vTaskDelay(pdMS_TO_TICKS(200));
  digitalWrite(PIN_SIM_RST, HIGH);
  vTaskDelay(pdMS_TO_TICKS(3000));
}

bool setup() {
  for (int i = 0; i < 5; ++i)
    if (at("AT")) break;
  if (!at("AT")) return false;
  at("ATE0");                     // no echo
  at("AT+CMGF=1");                // text mode SMS
  at("AT+CSCS=\"GSM\"");          // GSM-7 characters
  at("AT+CNMI=2,2,0,0,0");        // push incoming SMS as +CMT lines, don't store them
  at("AT+CMGD=1,4", "OK", 5000);  // clear old stored messages
  return true;
}

bool registered() {
  port.print("AT+CREG?\r");
  const uint32_t start = millis();
  while (millis() - start < 2000) {
    if (pump("+CREG:", 2000)) return strstr(line, ",1") != nullptr || strstr(line, ",5") != nullptr;
  }
  return false;
}

bool sendPart(const char* phone, const char* text) {
  char cmd[40];
  snprintf(cmd, sizeof(cmd), "AT+CMGS=\"%s\"", phone);
  port.print(cmd);
  port.print("\r");
  if (!pump(nullptr, 5000, true)) return false;  // wait for the '>' prompt
  port.print(text);
  port.write(0x1A);  // Ctrl+Z sends
  return pump("+CMGS:", 60000) && pump("OK", 5000);
}

void task(void*) {
  pinMode(PIN_SIM_RST, OUTPUT);
  digitalWrite(PIN_SIM_RST, HIGH);
  port.begin(9600, SERIAL_8N1, PIN_SIM_RX, PIN_SIM_TX);
  vTaskDelay(pdMS_TO_TICKS(3000));  // the modem needs a moment after power-up
  uint32_t lastCheck = 0;
  int failures = 0;
  for (;;) {
    const uint32_t now = millis();
    if (!isReady || now - lastCheck > 30000) {
      lastCheck = now;
      bool ok = (isReady || setup()) && registered();
      if (!ok && ++failures >= 4) {
        Serial.println("[sim] no answer or no network: resetting the modem");
        hardReset();
        failures = 0;
        isReady = false;
        continue;
      }
      if (ok) failures = 0;
      if (ok != isReady) Serial.printf("[sim] %s\n", ok ? "ready, on the network" : "not ready (no network?)");
      isReady = ok;
      if (ok) at("AT+CSQ");
    }

    char raw[64];
    if (xQueueReceive(rawQ, raw, 0) == pdTRUE) {
      port.print(raw);
      port.print("\r");
      const uint32_t t = millis();
      while (millis() - t < 3000) {
        while (port.available()) Serial.write(port.read());
        vTaskDelay(pdMS_TO_TICKS(10));
      }
    }

    OutSms sms;
    if (isReady && xQueuePeek(outQ, &sms, 0) == pdTRUE) {
      bool ok = true;
      for (const std::string& part : sm::splitSms(sms.text)) {
        if (!sendPart(sms.phone, part.c_str())) {
          ok = false;
          break;
        }
      }
      if (ok) {
        xQueueReceive(outQ, &sms, 0);
        Serial.printf("[sms] sent to %s\n", sms.phone);
      } else {
        Serial.printf("[sms] sending to %s failed, will retry\n", sms.phone);
        isReady = false;  // re-check the modem before trying again
        vTaskDelay(pdMS_TO_TICKS(5000));
      }
    }
    pump(nullptr, 0);  // incoming SMS
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}
}  // namespace

void begin() {
  outQ = xQueueCreate(24, sizeof(OutSms));
  ackQ = xQueueCreate(8, sizeof(InAck));
  rawQ = xQueueCreate(2, 64);
  xTaskCreatePinnedToCore(task, "modem", 6144, nullptr, 2, nullptr, 0);
}

bool sendSms(const char* phone, const std::string& text) {
  OutSms s;
  strlcpy(s.phone, phone, sizeof(s.phone));
  strlcpy(s.text, text.c_str(), sizeof(s.text));
  return xQueueSend(outQ, &s, 0) == pdTRUE;
}

bool takeAck(char* phoneOut) {
  InAck a;
  if (xQueueReceive(ackQ, &a, 0) != pdTRUE) return false;
  strlcpy(phoneOut, a.phone, sm::kPhoneLen);
  return true;
}

bool ready() { return isReady; }
int signal() { return rssi; }
int queued() { return outQ ? (int)uxQueueMessagesWaiting(outQ) : 0; }

void passthrough(const char* cmd) {
  char buf[64];
  strlcpy(buf, cmd, sizeof(buf));
  xQueueSend(rawQ, buf, 0);
}

}  // namespace modem
