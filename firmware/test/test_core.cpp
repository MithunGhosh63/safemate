// Host tests for the firmware's pure logic (no ESP32 needed):  sh firmware/test/run.sh
#include <math.h>
#include <stdio.h>
#include <string.h>

#include <string>
#include <vector>

#include "battery.h"
#include "escalation.h"
#include "gesture.h"
#include "locbuf.h"
#include "motion.h"
#include "phone.h"
#include "signing.h"
#include "sms_parse.h"
#include "sms_text.h"

static int failures = 0, checks = 0;
#define CHECK(cond)                                                    \
  do {                                                                 \
    checks++;                                                          \
    if (!(cond)) {                                                     \
      failures++;                                                      \
      printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond);         \
    }                                                                  \
  } while (0)
#define CHECK_EQ_STR(a, b)                                                                  \
  do {                                                                                      \
    checks++;                                                                               \
    std::string _a = (a), _b = (b);                                                         \
    if (_a != _b) {                                                                         \
      failures++;                                                                           \
      printf("  FAIL %s:%d\n    got:  %s\n    want: %s\n", __FILE__, __LINE__, _a.c_str(), _b.c_str()); \
    }                                                                                       \
  } while (0)

using namespace sm;

// ---------------------------------------------------------------------------
static void testPhone() {
  char out[kPhoneLen];
  CHECK(normalizeBdPhone("01711000011", out) && strcmp(out, "+8801711000011") == 0);
  CHECK(normalizeBdPhone("+8801711000011", out) && strcmp(out, "+8801711000011") == 0);
  CHECK(normalizeBdPhone("8801811000013", out) && strcmp(out, "+8801811000013") == 0);
  CHECK(normalizeBdPhone("01712-345 678", out) && strcmp(out, "+8801712345678") == 0);
  CHECK(!normalizeBdPhone("01211000011", out));   // operator digit must be 3-9
  CHECK(!normalizeBdPhone("+01711000011", out));
  CHECK(!normalizeBdPhone("0171100001", out));    // too short
  CHECK(!normalizeBdPhone("+447911123456", out)); // not Bangladesh
  CHECK(!normalizeBdPhone("01711OOOO11", out));
}

static void testBattery() {
  CHECK(batteryPercent(4.25f) == 100);
  CHECK(batteryPercent(3.20f) == 0);
  CHECK(batteryPercent(3.75f) == 30);
  int prev = -1;
  bool monotonic = true;
  for (float v = 3.2f; v <= 4.25f; v += 0.01f) {
    int p = batteryPercent(v);
    if (p < prev) monotonic = false;
    prev = p;
  }
  CHECK(monotonic);
}

// ---------------------------------------------------------------------------
struct Step {
  uint32_t until;  // run up to this time (ms)
  bool sos, cancel;
};
struct Ev {
  uint32_t t;
  Gesture g;
};
static std::vector<Ev> runGestures(const std::vector<Step>& steps) {
  Gestures g;
  std::vector<Ev> evs;
  uint32_t t = 0;
  for (const Step& s : steps) {
    for (; t < s.until; t += 10) {
      Gesture e = g.update(t, s.sos, s.cancel);
      if (e != Gesture::None) evs.push_back({t, e});
    }
  }
  return evs;
}
static bool only(const std::vector<Ev>& evs, std::vector<Gesture> want) {
  if (evs.size() != want.size()) return false;
  for (size_t i = 0; i < want.size(); ++i)
    if (evs[i].g != want[i]) return false;
  return true;
}

static void testGestures() {
  // SOS held 3 s -> one SosHold, at about 3 s
  auto e = runGestures({{1000, false, false}, {5000, true, false}, {6000, false, false}});
  CHECK(only(e, {Gesture::SosHold}));
  CHECK(e.size() == 1 && e[0].t >= 4000 && e[0].t <= 4050);
  // SOS released after 2 s -> nothing
  CHECK(runGestures({{1000, false, false}, {3000, true, false}, {5000, false, false}}).empty());
  // Cancel held 6 s -> CancelShort at 2 s, CancelHold at 5 s
  e = runGestures({{500, false, false}, {6500, false, true}, {7000, false, false}});
  CHECK(only(e, {Gesture::CancelShort, Gesture::CancelHold}));
  // tap, tap, hold 5 s -> SecretCancel (and the 2 s CancelShort on the way)
  e = runGestures({{500, false, false},
                   {700, false, true}, {900, false, false},   // tap 1
                   {1100, false, true}, {1300, false, false}, // tap 2
                   {6500, false, true}, {7000, false, false}});
  CHECK(only(e, {Gesture::CancelShort, Gesture::SecretCancel}));
  // only one tap before the hold -> normal CancelHold
  e = runGestures({{500, false, false}, {700, false, true}, {900, false, false}, {6500, false, true}, {7000, false, false}});
  CHECK(only(e, {Gesture::CancelShort, Gesture::CancelHold}));
  // taps too long ago (more than 3 s before the hold) -> normal CancelHold
  e = runGestures({{500, false, false},
                   {700, false, true}, {900, false, false},
                   {1100, false, true}, {1300, false, false},
                   {5000, false, false},
                   {11000, false, true}, {11500, false, false}});
  CHECK(only(e, {Gesture::CancelShort, Gesture::CancelHold}));
  // a slow press is not a tap
  e = runGestures({{500, false, false},
                   {1500, false, true}, {1700, false, false},  // 1 s press
                   {1900, false, true}, {2100, false, false},
                   {7500, false, true}, {8000, false, false}});
  CHECK(only(e, {Gesture::CancelShort, Gesture::CancelHold}));
  // both buttons 3 s -> TestHold only, no SosHold / Cancel events
  e = runGestures({{500, false, false}, {4000, true, true}, {9000, true, true}, {9500, false, false}});
  CHECK(only(e, {Gesture::TestHold}));
  // contact bounce shorter than the debounce time is ignored
  {
    Gestures g;
    bool any = false;
    for (uint32_t t = 0; t < 10000; t += 5)
      if (g.update(t, (t / 5) % 2 == 0, false) != Gesture::None) any = true;
    CHECK(!any);
  }
}

// ---------------------------------------------------------------------------
static Motion feed(MotionDetector& d, uint32_t& t, uint32_t durMs, float g) {
  Motion seen = Motion::None;
  for (uint32_t end = t + durMs; t < end; t += 20) {
    Motion m = d.update(t, 0, 0, g);
    if (m != Motion::None) seen = m;
  }
  return seen;
}

static void testMotion() {
  {
    MotionDetector d;
    uint32_t t = 0;
    CHECK(feed(d, t, 10000, 1.0f) == Motion::None);  // lying on a table
  }
  {
    MotionDetector d;
    uint32_t t = 0;
    feed(d, t, 2000, 1.0f);
    feed(d, t, 200, 0.2f);  // falling
    CHECK(feed(d, t, 60, 3.5f) == Motion::Fall);
    feed(d, t, 3000, 1.0f);
    feed(d, t, 200, 0.2f);
    CHECK(feed(d, t, 60, 3.5f) == Motion::None);  // inside the 20 s cooldown
  }
  {
    MotionDetector d;
    uint32_t t = 0;
    feed(d, t, 2000, 1.0f);
    feed(d, t, 20, 0.2f);  // too short to be a fall
    CHECK(feed(d, t, 60, 3.5f) == Motion::None);
  }
  {
    // Running: hard but perfectly regular steps -> not a struggle
    MotionDetector d;
    uint32_t t = 0;
    Motion m = Motion::None;
    for (int i = 0; i < 30; ++i) {
      Motion a = feed(d, t, 40, 2.8f);
      Motion b = feed(d, t, 300, 1.0f);
      if (a != Motion::None) m = a;
      if (b != Motion::None) m = b;
    }
    CHECK(m == Motion::None);
  }
  {
    // Struggle: hard jolts at irregular gaps
    MotionDetector d;
    uint32_t t = 0;
    static const uint32_t gaps[] = {120, 400, 160, 600, 140, 260, 520, 180, 300, 140};
    Motion m = Motion::None;
    for (uint32_t gap : gaps) {
      Motion a = feed(d, t, 40, 3.0f);
      Motion b = feed(d, t, gap, 1.0f);
      if (a != Motion::None) m = a;
      if (b != Motion::None) m = b;
    }
    CHECK(m == Motion::Struggle);
  }
  CHECK(fabsf(MotionDetector::magnitude(0.6f, 0.8f, 0) - 1.0f) < 1e-5f);
}

// ---------------------------------------------------------------------------
static void testSmsText() {
  CHECK_EQ_STR(ownerLabel("Farha Islam"), "Farha Islam");
  CHECK_EQ_STR(ownerLabel("  Farha   Islam  "), "Farha Islam");
  CHECK_EQ_STR(ownerLabel("ফারহা"), "Your SafeMate contact");
  CHECK_EQ_STR(ownerLabel("Mou 😊"), "Mou");
  CHECK_EQ_STR(ownerLabel(nullptr), "Your SafeMate contact");

  GeoPoint fix{true, 23.8151, 90.4255, 8};
  const char* url = "https://safemate.example.com/a/y8MqVbo6S6GQyo-nxZ2miw.Hyd0B1ygHscefZync-XOuG3f";
  std::string sos = sosText("Farha Islam", fix, url);
  CHECK(sos.find("SafeMate SOS: Farha Islam needs help.") == 0);
  CHECK(sos.find("https://maps.google.com/?q=23.81510,90.42550") != std::string::npos);
  CHECK(sos.find(url) != std::string::npos);
  CHECK(sos.find("Reply OK") != std::string::npos);

  // Offline SOS must fit in a single SMS
  std::string off = sosText("Farha Islam", fix, nullptr);
  CHECK(off.size() <= 160);
  CHECK(splitSms(off).size() == 1);
  CHECK(sosText("Farha Islam", GeoPoint(), nullptr).find("Location not found") != std::string::npos);

  // Long texts split at spaces, never more than 160, and nothing lost
  for (const std::string& s : {sos, warningText("Farha Islam", fix, url), linkText("Farha Islam", url)}) {
    auto parts = splitSms(s);
    std::string joined;
    bool ok = true;
    for (auto& p : parts) {
      if (p.size() > 160) ok = false;
      joined += (joined.empty() ? "" : " ") + p;
    }
    CHECK(ok);
    CHECK_EQ_STR(joined, s);
  }
  // The live link is never cut in half
  auto parts = splitSms(sos);
  bool urlWhole = false;
  for (auto& p : parts)
    if (p.find(url) != std::string::npos) urlWhole = true;
  CHECK(urlWhole);
  // "Map:" / "Live:" never end one SMS with the link in the next
  for (const std::string& s : {sos, warningText("Farha Islam", fix, url)})
    for (auto& p : splitSms(s)) CHECK(p.back() != ':');
  CHECK(splitSms(warningText("Farha Islam", fix, nullptr)).size() == 1);
  CHECK(warningText("Farha", fix, nullptr).find("Do NOT call her") != std::string::npos);
  CHECK(safeText("Farha", false).find("is safe now") != std::string::npos);
  CHECK(testText("Farha Islam", fix).find("only a test") != std::string::npos);
  CHECK(splitSms(testText("Farha Islam", fix)).size() == 1);
  CHECK(safeText("Farha", true).find("mistake") != std::string::npos);
  // every character is plain ASCII (GSM-7 safe)
  bool ascii = true;
  for (unsigned char c : sos + warningText("Farha", fix, url))
    if (c < 32 || c > 126 || c == '`' || c == '~' || c == '^' || c == '{' || c == '}' || c == '[' || c == ']' || c == '\\' || c == '|')
      ascii = false;
  CHECK(ascii);
}

static void testSmsParse() {
  char p[kPhoneLen];
  CHECK(parseCmtSender("+CMT: \"+8801711000011\",\"\",\"26/10/31,17:45:12+24\"", p) && strcmp(p, "+8801711000011") == 0);
  CHECK(parseCmtSender("+CMT: \"01811000013\",\"Nadia\",\"26/10/31,17:45:12+24\"", p) && strcmp(p, "+8801811000013") == 0);
  CHECK(!parseCmtSender("+CMT: \"GP-INFO\",\"\",\"26/10/31\"", p));  // operator messages
  CHECK(!parseCmtSender("RING", p));
  CHECK(isAckReply("OK"));
  CHECK(isAckReply("ok"));
  CHECK(isAckReply("  Ok, coming!"));
  CHECK(isAckReply("Yes"));
  CHECK(isAckReply("coming"));
  CHECK(isAckReply("aschi"));
  CHECK(!isAckReply("No"));
  CHECK(!isAckReply("Who is this?"));
  CHECK(!isAckReply(""));
  CHECK(!isAckReply("okra"));
}

static void testSigning() {
  // Reference values made by the server's own signDeviceRequest() (apps/api/src/services/devices.ts)
  const std::string body =
      "{\"trigger\":\"button\",\"clientRef\":\"b17-0042\",\"battery\":86,\"location\":{\"lat\":23.8151,\"lng\":90.4255,\"accuracy\":8}}";
  CHECK_EQ_STR(signRequest("s3cr3t-device-key", "POST", "/api/device/v1/alerts", "1793433600", "n0nce-AbC_123", body),
               "1a2fc210b008dfc8ad144028716b1558c84f296fe1c025945eeb82fa8d1dc3db");
  CHECK_EQ_STR(signRequest("s3cr3t-device-key", "GET", "/api/device/v1/alerts/f57d9921-0000-4000-8000-000000000001", "1793433601",
                           "n0nce-XyZ_456", ""),
               "88638e82182ae7f8aae7f5643519808b19eb99153eb92de260487d80e5483af4");
  CHECK_EQ_STR(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
}

static void testEscalation() {
  OfflineEscalation e;
  CHECK(e.due(0) == 0);  // not started
  e.start(1000, 5, 2, 120000);
  CHECK(e.due(1000) == 2);
  e.sent(1000, 2);
  CHECK(e.due(60000) == 0);
  CHECK(e.due(121000) == 2);
  e.sent(121000, 2);
  CHECK(e.next() == 4);
  CHECK(e.due(241000) == 1);
  e.sent(241000, 1);
  CHECK(e.due(999999) == 0);  // everyone told
  e.start(0, 3, 0, 10);       // silly settings are clamped
  CHECK(e.due(0) == 1);
  e.sent(0, 1);
  CHECK(e.due(10000) == 0);
  CHECK(e.due(30000) == 1);
  e.stop();
  CHECK(e.due(60000) == 0);
}

static void testLocBuf() {
  LocationBuffer b;
  for (int i = 0; i < 70; ++i) b.push({(double)i, 0, 5, (uint32_t)i});
  CHECK(b.size() == LocationBuffer::kCap);
  LocPoint out[50];
  CHECK(b.peek(out, 50) == 50);
  CHECK(out[0].lat == 10);  // the 10 oldest were dropped
  b.drop(50);
  CHECK(b.size() == 10);
  CHECK(b.peek(out, 50) == 10 && out[0].lat == 60 && out[9].lat == 69);
  b.drop(99);
  CHECK(b.size() == 0);
}

int main() {
  struct {
    const char* name;
    void (*fn)();
  } tests[] = {{"phone", testPhone},       {"battery", testBattery},   {"gestures", testGestures},
               {"motion", testMotion},     {"sms text", testSmsText},  {"sms parse", testSmsParse},
               {"signing", testSigning},   {"escalation", testEscalation}, {"location buffer", testLocBuf}};
  for (auto& t : tests) {
    int before = failures;
    t.fn();
    printf("%s %s\n", failures == before ? "ok  " : "FAIL", t.name);
  }
  printf("\n%d checks, %d failed\n", checks, failures);
  return failures ? 1 : 0;
}
