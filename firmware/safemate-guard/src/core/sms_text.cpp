#include "sms_text.h"

#include <stdio.h>

namespace sm {

std::string ownerLabel(const char* name) {
  std::string out;
  int letters = 0;
  bool space = false;
  for (const char* p = name ? name : ""; *p; ++p) {
    const char c = *p;
    const bool letter = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    if (letter || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '\'') {
      if (space && !out.empty()) out += ' ';
      space = false;
      out += c;
      if (letter) letters++;
    } else if (c == ' ') {
      space = true;
    }
    // anything else (Bangla, emoji, symbols) is dropped
    if (out.size() >= 24) break;
  }
  if (letters < 2) return "Your SafeMate contact";
  return out;
}

std::string mapsLink(double lat, double lng) {
  char buf[64];
  snprintf(buf, sizeof(buf), "https://maps.google.com/?q=%.5f,%.5f", lat, lng);
  return buf;
}

static std::string where(const GeoPoint& fix) {
  return fix.valid ? "Map: " + mapsLink(fix.lat, fix.lng) : std::string("Location not found yet, call her.");
}

std::string sosText(const std::string& owner, const GeoPoint& fix, const char* url) {
  std::string s = "SafeMate SOS: " + owner + " needs help. " + where(fix);
  if (url && *url) s += std::string(" Live: ") + url;
  s += " Reply OK if you are coming.";
  return s;
}

std::string testText(const std::string& owner, const GeoPoint& fix) {
  return "SafeMate TEST from " + owner + ": this is only a test of her safety device, nothing to do. " + where(fix);
}

std::string linkText(const std::string& owner, const char* url) {
  return "SafeMate: live map for " + owner + ". Tap to tell her you are coming: " + std::string(url ? url : "");
}

std::string warningText(const std::string& owner, const GeoPoint& fix, const char* url) {
  std::string s = "SafeMate WARNING: " + owner + " was forced to cancel, may be in danger. Do NOT call her. Go to her or call 999. " +
                  where(fix);
  if (url && *url) s += std::string(" Live: ") + url;
  return s;
}

std::string safeText(const std::string& owner, bool mistake) {
  return mistake ? "SafeMate: " + owner + "'s alert was a mistake. She is OK. Thank you."
                 : "SafeMate: " + owner + " is safe now. Thank you for helping.";
}

std::vector<std::string> splitSms(const std::string& text, size_t maxLen) {
  // Words, with a label ending in ':' kept together with what follows ("Map: https://...").
  std::vector<std::string> words;
  size_t i = 0;
  while (i < text.size()) {
    size_t j = text.find(' ', i);
    if (j == std::string::npos) j = text.size();
    std::string w = text.substr(i, j - i);
    i = j + 1;
    if (w.empty()) continue;
    if (!words.empty() && words.back().back() == ':' && words.back().find(' ') == std::string::npos &&
        words.back().size() + 1 + w.size() <= maxLen) {
      words.back() += " " + w;
    } else {
      words.push_back(w);
    }
  }
  std::vector<std::string> parts;
  std::string cur;
  for (std::string word : words) {
    while (word.size() > maxLen) {  // a single very long word: hard cut
      if (!cur.empty()) {
        parts.push_back(cur);
        cur.clear();
      }
      parts.push_back(word.substr(0, maxLen));
      word = word.substr(maxLen);
    }
    if (word.empty()) continue;
    if (cur.empty()) cur = word;
    else if (cur.size() + 1 + word.size() <= maxLen) cur += " " + word;
    else {
      parts.push_back(cur);
      cur = word;
    }
  }
  if (!cur.empty()) parts.push_back(cur);
  return parts;
}

}  // namespace sm
