#pragma once
// What the device remembers across restarts (ESP32 flash, "Preferences"):
// her name, her settings and her trusted people, so SMS works with no internet.
#include <stdint.h>

#include "src/core/phone.h"

namespace store {

constexpr int kMaxContacts = 10;

struct Contact {
  char name[40];
  char phone[sm::kPhoneLen];
};

struct Data {
  char ownerName[48] = "";
  char smsName[25] = "";   // her name in English letters for SMS ("" = use a neutral label)
  int perRound = 2;        // initialNotifyCount
  int escalateSec = 120;   // escalateAfterSec
  int contactCount = 0;
  Contact contacts[kMaxContacts];
};

void begin();
const Data& get();
void save(const Data& d);   // from a heartbeat
uint32_t nextClientRef(char* out, int len);  // "b17-0042": unique per alert, survives restarts

}  // namespace store
