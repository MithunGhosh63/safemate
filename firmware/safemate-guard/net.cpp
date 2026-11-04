#include "net.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_random.h>
#include <time.h>

#include <mutex>
#include <string>
#include <vector>

#include "config.h"
#include "src/core/signing.h"

namespace net {
namespace {

std::mutex mu;  // guards everything below

// What the server still has to be told about the current alert.
struct Pending {
  uint32_t gen = 0;            // changes with every new alert, so late answers about an old one are ignored
  bool sessionOpen = false;
  bool alertWanted = false;
  char trigger[8] = "";
  char clientRef[24] = "";
  sm::GeoPoint firstFix;
  int firstBattery = -1;
  char alertId[40] = "";
  std::vector<std::string> smsSent;
  std::vector<std::string> acks;
  bool duress = false;
  bool resolve = false;
  bool mistake = false;
  sm::LocationBuffer locs;
  bool heartbeatWanted = true;
  int battery = -1;
};
Pending pend;
Status stat;
bool hbFresh = false;
store::Data hbData;

uint32_t nextHeartbeat = 0, nextPoll = 0, lastLocUpload = 0, backoffUntil = 0, idleSince = 0;

// ---------------------------------------------------------------------------
// HTTPS + signing
// ---------------------------------------------------------------------------

// Returns the HTTP status (negative = no connection). `resp` gets the JSON answer.
int call(const char* method, const String& path, const String& body, JsonDocument& resp) {
  const String fullPath = String(SM_API_PREFIX) + path;
  const String url = String(SM_SERVER) + fullPath;
  char ts[16], nonce[28];
  snprintf(ts, sizeof(ts), "%lu", (unsigned long)time(nullptr));
  snprintf(nonce, sizeof(nonce), "%08lx%08lx%08lx", (unsigned long)esp_random(), (unsigned long)esp_random(),
           (unsigned long)esp_random());
  const std::string sig = sm::signRequest(SM_DEVICE_SECRET, method, fullPath.c_str(), ts, nonce, body.c_str());

  HTTPClient http;
  WiFiClientSecure tls;
  WiFiClient plain;
  bool begun;
  if (url.startsWith("https://")) {
    tls.setCACert(SM_ROOT_CA);
    begun = http.begin(tls, url);
  } else {
#if SM_ALLOW_HTTP
    begun = http.begin(plain, url);
#else
    Serial.println("[net] SM_SERVER is http:// but SM_ALLOW_HTTP is 0 (see secrets.h)");
    return -2;
#endif
  }
  if (!begun) return -1;
  http.setConnectTimeout(8000);
  http.setTimeout(10000);
  http.addHeader("X-SM-Device", SM_DEVICE_ID);
  http.addHeader("X-SM-Timestamp", ts);
  http.addHeader("X-SM-Nonce", nonce);
  http.addHeader("X-SM-Signature", sig.c_str());
  int code;
  if (strcmp(method, "POST") == 0) {
    if (body.length()) http.addHeader("Content-Type", "application/json");
    code = http.POST(body);
  } else {
    code = http.GET();
  }
  if (code > 0) {
    const String text = http.getString();
    resp.clear();
    if (text.length()) deserializeJson(resp, text);
  }
  http.end();
  if (code <= 0) Serial.printf("[net] %s %s failed: %s\n", method, path.c_str(), HTTPClient::errorToString(code).c_str());
  else if (code >= 400) Serial.printf("[net] %s %s -> %d %s\n", method, path.c_str(), code, (const char*)(resp["error"] | ""));
  return code;
}

bool ok(int code) { return code >= 200 && code < 300; }

// Server answers about an alert all have the same shape (DEVICE_API.md, POST /alerts).
void applyAlertStatus(JsonDocument& d) {
  // caller holds `mu`
  stat.lastOkMs = millis();
  stat.authError = false;
  if (const char* id = d["alertId"]) {
    strlcpy(stat.alertId, id, sizeof(stat.alertId));
    strlcpy(pend.alertId, id, sizeof(pend.alertId));
  }
  stat.haveAlert = pend.alertId[0] != '\0';
  stat.resolved = strcmp(d["status"] | "active", "resolved") == 0;
  stat.duress = d["duress"] | false;
  stat.helpComing = d["helpComing"] | false;
  stat.coming[0] = '\0';
  for (JsonVariant n : d["comingNames"].as<JsonArray>()) {
    if (stat.coming[0]) strlcat(stat.coming, ", ", sizeof(stat.coming));
    strlcat(stat.coming, n | "", sizeof(stat.coming));
  }
  stat.targetCount = 0;
  for (JsonVariant t : d["smsTargets"].as<JsonArray>()) {
    if (stat.targetCount >= kMaxTargets) break;
    Target& x = stat.targets[stat.targetCount];
    if (!sm::normalizeBdPhone(t["phone"] | "", x.phone)) continue;
    strlcpy(x.name, t["name"] | "", sizeof(x.name));
    strlcpy(x.url, t["url"] | "", sizeof(x.url));
    stat.targetCount++;
  }
  stat.seq++;
}

void iso8601(uint32_t epoch, char* out, size_t n) {
  time_t t = epoch;
  struct tm tm;
  gmtime_r(&t, &tm);
  strftime(out, n, "%Y-%m-%dT%H:%M:%SZ", &tm);
}

// ---------------------------------------------------------------------------
// WiFi and time
// ---------------------------------------------------------------------------

bool ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  static const char* const ssids[] = {SM_WIFI_1_SSID, SM_WIFI_2_SSID, SM_WIFI_3_SSID};
  static const char* const passes[] = {SM_WIFI_1_PASS, SM_WIFI_2_PASS, SM_WIFI_3_PASS};
  WiFi.mode(WIFI_STA);
  for (int i = 0; i < 3; ++i) {
    if (!ssids[i][0]) continue;
    WiFi.begin(ssids[i], passes[i]);
    const uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 12000) vTaskDelay(pdMS_TO_TICKS(200));
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("[net] WiFi connected: %s (%d dBm)\n", ssids[i], WiFi.RSSI());
      return true;
    }
    WiFi.disconnect();
  }
  return false;
}

bool ensureTime() {
  if (time(nullptr) > 1700000000) return true;  // the signature needs the real time (GPS may have set it)
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.cloudflare.com");
  const uint32_t start = millis();
  while (time(nullptr) < 1700000000 && millis() - start < 10000) vTaskDelay(pdMS_TO_TICKS(200));
  if (time(nullptr) < 1700000000) {
    Serial.println("[net] could not get the time (NTP)");
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// One request per call, most important first. Returns false if a request failed.
// ---------------------------------------------------------------------------

void clearAlertLocked() {
  pend.alertWanted = false;
  pend.alertId[0] = '\0';
  pend.smsSent.clear();
  pend.acks.clear();
  pend.duress = pend.resolve = false;
  pend.locs.clear();
  stat.haveAlert = stat.resolved = stat.duress = stat.helpComing = false;
  stat.alertId[0] = stat.coming[0] = '\0';
  stat.targetCount = 0;
}

bool alertWorkLocked() {
  return pend.alertWanted && !pend.alertId[0] ? true
         : pend.alertId[0] && (!pend.smsSent.empty() || !pend.acks.empty() || pend.duress || pend.resolve || pend.locs.size());
}

bool hasWork(uint32_t now) {
  std::lock_guard<std::mutex> l(mu);
  if (!pend.sessionOpen && pend.alertId[0] && !alertWorkLocked()) clearAlertLocked();  // finished
  if (pend.sessionOpen || alertWorkLocked()) return true;
  return pend.heartbeatWanted || (int32_t)(now - nextHeartbeat) >= 0;
}

bool step(uint32_t now) {
  JsonDocument resp;
  JsonDocument body;
  String text;
  String id;
  uint32_t gen;
  {
    std::lock_guard<std::mutex> l(mu);
    gen = pend.gen;
    id = pend.alertId;
  }

  // 1. Tell the server an alert started.
  bool wantAlert;
  {
    std::lock_guard<std::mutex> l(mu);
    wantAlert = pend.alertWanted && !pend.alertId[0];
    if (wantAlert) {
      body["trigger"] = pend.trigger;
      body["clientRef"] = pend.clientRef;
      if (pend.firstBattery >= 0) body["battery"] = pend.firstBattery;
      if (pend.firstFix.valid) {
        body["location"]["lat"] = pend.firstFix.lat;
        body["location"]["lng"] = pend.firstFix.lng;
        body["location"]["accuracy"] = pend.firstFix.accuracy;
      }
    }
  }
  if (wantAlert) {
    serializeJson(body, text);
    const int code = call("POST", "/alerts", text, resp);
    std::lock_guard<std::mutex> l(mu);
    if (gen != pend.gen) return true;
    if (ok(code)) {
      applyAlertStatus(resp);
      Serial.printf("[net] alert %s: %s\n", resp["created"] | false ? "created" : "joined", pend.alertId);
      nextPoll = millis() + SM_POLL_MS;
      return true;
    }
    if (code == 401) stat.authError = true;
    else if (code >= 400 && code < 500) pend.alertWanted = false;  // the server will never accept it
    return false;
  }
  if (!id.length()) goto idle;

  // 2. SMS this device has sent.
  {
    std::vector<std::string> phones;
    {
      std::lock_guard<std::mutex> l(mu);
      for (size_t i = 0; i < pend.smsSent.size() && i < 10; ++i) phones.push_back(pend.smsSent[i]);
    }
    if (!phones.empty()) {
      for (auto& p : phones) body["phones"].add(p.c_str());
      serializeJson(body, text);
      const int code = call("POST", "/alerts/" + id + "/sms-sent", text, resp);
      std::lock_guard<std::mutex> l(mu);
      if (gen != pend.gen) return true;
      if (ok(code) || (code >= 400 && code < 500 && code != 401)) {
        pend.smsSent.erase(pend.smsSent.begin(), pend.smsSent.begin() + phones.size());
        if (ok(code)) applyAlertStatus(resp);
        return true;
      }
      if (code == 401) stat.authError = true;
      return false;
    }
  }

  // 3. "OK" replies received by SMS.
  {
    std::string phone;
    {
      std::lock_guard<std::mutex> l(mu);
      if (!pend.acks.empty()) phone = pend.acks.front();
    }
    if (!phone.empty()) {
      body["fromPhone"] = phone.c_str();
      serializeJson(body, text);
      const int code = call("POST", "/alerts/" + id + "/sms-ack", text, resp);
      std::lock_guard<std::mutex> l(mu);
      if (gen != pend.gen) return true;
      if (ok(code) || (code >= 400 && code < 500 && code != 401)) {
        if (!pend.acks.empty()) pend.acks.erase(pend.acks.begin());
        if (ok(code)) applyAlertStatus(resp);
        return true;
      }
      return false;
    }
  }

  // 4. Secret cancel.
  {
    bool duress;
    {
      std::lock_guard<std::mutex> l(mu);
      duress = pend.duress;
    }
    if (duress) {
      const int code = call("POST", "/alerts/" + id + "/duress", "", resp);
      std::lock_guard<std::mutex> l(mu);
      if (gen != pend.gen) return true;
      if (ok(code) || (code >= 400 && code < 500 && code != 401)) {
        pend.duress = false;
        if (ok(code)) applyAlertStatus(resp);
        return true;
      }
      return false;
    }
  }

  // 5. Locations: every SM_LOCATION_EVERY_MS, or sooner if many are waiting / the alert is ending.
  {
    sm::LocPoint pts[20];
    int n = 0;
    int battery;
    {
      std::lock_guard<std::mutex> l(mu);
      const bool due = now - lastLocUpload >= SM_LOCATION_EVERY_MS || pend.locs.size() >= 10 || pend.resolve;
      if (due) n = pend.locs.peek(pts, 20);
      battery = pend.battery;
    }
    if (n) {
      JsonArray arr = body["locations"].to<JsonArray>();
      for (int i = 0; i < n; ++i) {
        JsonObject o = arr.add<JsonObject>();
        o["lat"] = pts[i].lat;
        o["lng"] = pts[i].lng;
        o["accuracy"] = pts[i].accuracy;
        if (pts[i].epoch) {
          char iso[24];
          iso8601(pts[i].epoch, iso, sizeof(iso));
          o["recordedAt"] = iso;
        }
      }
      if (battery >= 0) body["battery"] = battery;
      serializeJson(body, text);
      const int code = call("POST", "/alerts/" + id + "/locations", text, resp);
      std::lock_guard<std::mutex> l(mu);
      if (gen != pend.gen) return true;
      if (ok(code)) {
        pend.locs.drop(n);
        lastLocUpload = millis();
        applyAlertStatus(resp);
        nextPoll = millis() + SM_POLL_MS;
        return true;
      }
      if (code == 409) {  // the alert was ended (in the app): nothing more to send
        pend.locs.clear();
        stat.resolved = true;
        stat.seq++;
        return true;
      }
      if (code >= 400 && code < 500 && code != 401) {
        pend.locs.drop(n);
        return true;
      }
      return false;
    }
  }

  // 6. She is safe.
  {
    bool resolve, mistake;
    {
      std::lock_guard<std::mutex> l(mu);
      resolve = pend.resolve;
      mistake = pend.mistake;
    }
    if (resolve) {
      body["reason"] = mistake ? "false_alarm" : "safe";
      serializeJson(body, text);
      const int code = call("POST", "/alerts/" + id + "/resolve", text, resp);
      std::lock_guard<std::mutex> l(mu);
      if (gen != pend.gen) return true;
      if (ok(code) || (code >= 400 && code < 500 && code != 401)) {
        pend.resolve = false;
        if (ok(code)) applyAlertStatus(resp);
        return true;
      }
      return false;
    }
  }

  // 7. While the alert is open: ask for news.
  {
    bool poll;
    {
      std::lock_guard<std::mutex> l(mu);
      poll = pend.sessionOpen && (int32_t)(now - nextPoll) >= 0;
    }
    if (poll) {
      const int code = call("GET", "/alerts/" + id, "", resp);
      std::lock_guard<std::mutex> l(mu);
      nextPoll = millis() + SM_POLL_MS;
      if (gen != pend.gen) return true;
      if (ok(code)) {
        applyAlertStatus(resp);
        return true;
      }
      if (code == 401) stat.authError = true;
      return code >= 400 && code < 500;
    }
  }

idle:
  // 8. Check in: battery, and fresh contacts for offline SMS.
  {
    bool hb;
    int battery;
    {
      std::lock_guard<std::mutex> l(mu);
      hb = !pend.sessionOpen && (pend.heartbeatWanted || (int32_t)(now - nextHeartbeat) >= 0);
      battery = pend.battery;
    }
    if (hb) {
      if (battery >= 0) body["battery"] = battery;
      body["firmware"] = SM_FIRMWARE_VERSION;
      body["rssi"] = WiFi.RSSI();
      serializeJson(body, text);
      const int code = call("POST", "/heartbeat", text, resp);
      std::lock_guard<std::mutex> l(mu);
      if (ok(code)) {
        store::Data d;
        strlcpy(d.ownerName, resp["ownerName"] | "", sizeof(d.ownerName));
        strlcpy(d.smsName, resp["smsName"] | "", sizeof(d.smsName));
        d.perRound = resp["settings"]["initialNotifyCount"] | SM_DEFAULT_PER_ROUND;
        d.escalateSec = resp["settings"]["escalateAfterSec"] | SM_DEFAULT_ESCALATE_SEC;
        d.contactCount = 0;
        for (JsonVariant c : resp["contacts"].as<JsonArray>()) {
          if (d.contactCount >= store::kMaxContacts) break;
          store::Contact& x = d.contacts[d.contactCount];
          if (!sm::normalizeBdPhone(c["phone"] | "", x.phone)) continue;
          strlcpy(x.name, c["name"] | "", sizeof(x.name));
          d.contactCount++;
        }
        hbData = d;
        hbFresh = true;
        pend.heartbeatWanted = false;
        nextHeartbeat = millis() + SM_HEARTBEAT_MIN * 60000UL;
        stat.lastOkMs = millis();
        stat.authError = false;
        Serial.printf("[net] heartbeat ok: %s, %d contacts saved for offline SMS\n", d.ownerName, d.contactCount);
        return true;
      }
      if (code == 401) {
        stat.authError = true;
        nextHeartbeat = millis() + 60000;  // wrong id/secret or clock: try again in a minute
        pend.heartbeatWanted = false;
        return true;
      }
      return false;
    }
  }
  return true;
}

void task(void*) {
  for (;;) {
    const uint32_t now = millis();
    {
      std::lock_guard<std::mutex> l(mu);
      stat.wifi = WiFi.status() == WL_CONNECTED;
    }
    if (!hasWork(now)) {
      // Nothing to do: turn WiFi off after a while to save battery.
      if (!idleSince) idleSince = now;
      if (WiFi.status() == WL_CONNECTED && now - idleSince > 20000) {
        WiFi.disconnect(true);
        WiFi.mode(WIFI_OFF);
        Serial.println("[net] idle: WiFi off");
      }
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }
    idleSince = 0;
    if ((int32_t)(now - backoffUntil) < 0) {
      vTaskDelay(pdMS_TO_TICKS(200));
      continue;
    }
    if (!ensureWifi()) {
      backoffUntil = millis() + 15000;
      continue;
    }
    if (!ensureTime()) {
      backoffUntil = millis() + 5000;
      continue;
    }
    if (!step(now)) backoffUntil = millis() + 5000;
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

}  // namespace

// ---------------------------------------------------------------------------

void begin() { xTaskCreatePinnedToCore(task, "net", 12288, nullptr, 1, nullptr, 0); }

void startAlert(const char* trigger, const char* clientRef, const sm::GeoPoint& fix, int battery) {
  std::lock_guard<std::mutex> l(mu);
  clearAlertLocked();  // a new alert replaces anything left from the last one
  pend.gen++;
  pend.sessionOpen = true;
  pend.alertWanted = true;
  strlcpy(pend.trigger, trigger, sizeof(pend.trigger));
  strlcpy(pend.clientRef, clientRef, sizeof(pend.clientRef));
  pend.firstFix = fix;
  pend.firstBattery = battery;
  backoffUntil = 0;
}

void addLocation(const sm::LocPoint& p) {
  std::lock_guard<std::mutex> l(mu);
  pend.locs.push(p);
}

void reportSmsSent(const char* phone) {
  std::lock_guard<std::mutex> l(mu);
  for (auto& p : pend.smsSent)
    if (p == phone) return;
  pend.smsSent.push_back(phone);
}

void reportAck(const char* phone) {
  std::lock_guard<std::mutex> l(mu);
  for (auto& p : pend.acks)
    if (p == phone) return;
  pend.acks.push_back(phone);
}

void reportDuress() {
  std::lock_guard<std::mutex> l(mu);
  pend.duress = true;
  backoffUntil = 0;
}

void reportResolve(bool mistake) {
  std::lock_guard<std::mutex> l(mu);
  pend.resolve = true;
  pend.mistake = mistake;
  backoffUntil = 0;
}

void sessionClosed() {
  std::lock_guard<std::mutex> l(mu);
  pend.sessionOpen = false;
  pend.heartbeatWanted = true;  // refresh contacts afterwards
}

void requestHeartbeat() {
  std::lock_guard<std::mutex> l(mu);
  pend.heartbeatWanted = true;
}

void setBattery(int percent) {
  std::lock_guard<std::mutex> l(mu);
  pend.battery = percent;
}

Status status() {
  std::lock_guard<std::mutex> l(mu);
  return stat;
}

bool takeHeartbeat(store::Data& out) {
  std::lock_guard<std::mutex> l(mu);
  if (!hbFresh) return false;
  out = hbData;
  hbFresh = false;
  return true;
}

}  // namespace net
