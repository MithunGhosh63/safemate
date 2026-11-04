#pragma once
// SMS the device sends. Plain English letters only (GSM-7), so one SMS carries 160 characters;
// SIM800L text mode can't join parts, so longer texts are sent as separate SMS (split at spaces).
#include <stddef.h>

#include <string>
#include <vector>

namespace sm {

struct GeoPoint {
  bool valid = false;
  double lat = 0, lng = 0;
  float accuracy = 0;  // metres
};

// Her name as it can travel in GSM-7. Names in Bangla letters can't, so then a neutral label is used
// (tell users to write their name in English letters in the app if they use the Guard).
std::string ownerLabel(const char* name);

std::string mapsLink(double lat, double lng);

// First SMS. `url` = her live page for this contact (nullptr when offline).
std::string sosText(const std::string& owner, const GeoPoint& fix, const char* url);
// Sent once to people who got the offline SMS, when the live link becomes available.
std::string linkText(const std::string& owner, const char* url);
// Test alert: clearly not an emergency.
std::string testText(const std::string& owner, const GeoPoint& fix);
// After the secret cancel.
std::string warningText(const std::string& owner, const GeoPoint& fix, const char* url);
// After "I'm safe" (or "it was a mistake"), to everyone who got an SMS.
std::string safeText(const std::string& owner, bool mistake);

// Splits at spaces into SMS of at most `maxLen` characters.
std::vector<std::string> splitSms(const std::string& text, size_t maxLen = 160);

}  // namespace sm
