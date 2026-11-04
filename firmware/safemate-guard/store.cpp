#include "store.h"

#include <Arduino.h>
#include <Preferences.h>
#include <stdio.h>
#include <string.h>

#include "config.h"

namespace store {
namespace {
Preferences prefs;
Data data;
uint32_t boot = 0;
uint32_t seq = 0;

// Contacts are kept as "phone<TAB>name<NEWLINE>..." in one string.
String encode(const Data& d) {
  String s;
  for (int i = 0; i < d.contactCount; ++i) {
    s += d.contacts[i].phone;
    s += '\t';
    s += d.contacts[i].name;
    s += '\n';
  }
  return s;
}

void decode(const String& s, Data& d) {
  d.contactCount = 0;
  int start = 0;
  while (start < (int)s.length() && d.contactCount < kMaxContacts) {
    int nl = s.indexOf('\n', start);
    if (nl < 0) nl = s.length();
    String line = s.substring(start, nl);
    start = nl + 1;
    int tab = line.indexOf('\t');
    if (tab <= 0) continue;
    Contact& c = d.contacts[d.contactCount];
    if (!sm::normalizeBdPhone(line.substring(0, tab).c_str(), c.phone)) continue;
    strlcpy(c.name, line.substring(tab + 1).c_str(), sizeof(c.name));
    d.contactCount++;
  }
}
}  // namespace

void begin() {
  prefs.begin("safemate", false);
  strlcpy(data.ownerName, prefs.getString("owner", "").c_str(), sizeof(data.ownerName));
  strlcpy(data.smsName, prefs.getString("smsName", "").c_str(), sizeof(data.smsName));
  data.perRound = prefs.getInt("perRound", SM_DEFAULT_PER_ROUND);
  data.escalateSec = prefs.getInt("escSec", SM_DEFAULT_ESCALATE_SEC);
  decode(prefs.getString("contacts", ""), data);
  boot = prefs.getUInt("boot", 0) + 1;
  prefs.putUInt("boot", boot);
  seq = 0;
}

const Data& get() { return data; }

void save(const Data& d) {
  // Only write when something changed: flash has limited write cycles.
  const bool same = strcmp(d.ownerName, data.ownerName) == 0 && strcmp(d.smsName, data.smsName) == 0 &&
                    d.perRound == data.perRound &&
                    d.escalateSec == data.escalateSec && encode(d) == encode(data);
  data = d;
  if (same) return;
  prefs.putString("owner", d.ownerName);
  prefs.putString("smsName", d.smsName);
  prefs.putInt("perRound", d.perRound);
  prefs.putInt("escSec", d.escalateSec);
  prefs.putString("contacts", encode(d));
}

uint32_t nextClientRef(char* out, int len) {
  seq++;
  snprintf(out, len, "b%lu-%04lu", (unsigned long)boot, (unsigned long)seq);
  return seq;
}

}  // namespace store
