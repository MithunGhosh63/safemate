#include "sms_parse.h"

#include <ctype.h>
#include <string.h>

#include "phone.h"

namespace sm {

bool parseCmtSender(const char* line, char* phoneOut) {
  const char* p = strstr(line, "+CMT:");
  if (!p) return false;
  p = strchr(p, '"');
  if (!p) return false;
  const char* end = strchr(p + 1, '"');
  if (!end || end - p - 1 >= 24) return false;
  char raw[24];
  memcpy(raw, p + 1, end - p - 1);
  raw[end - p - 1] = '\0';
  return normalizeBdPhone(raw, phoneOut);
}

bool isAckReply(const char* body) {
  // First word, letters only, upper case.
  char word[16];
  size_t n = 0;
  const char* p = body;
  while (*p && !isalpha((unsigned char)*p)) {
    if (!isspace((unsigned char)*p) && !ispunct((unsigned char)*p)) return false;
    ++p;
  }
  while (*p && isalpha((unsigned char)*p) && n < sizeof(word) - 1) word[n++] = (char)toupper((unsigned char)*p++);
  word[n] = '\0';
  static const char* const kYes[] = {"OK", "OKAY", "OKK", "YES", "Y", "COMING", "ASCHI", "ASHCHI", "ASCHHI"};
  for (const char* y : kYes)
    if (strcmp(word, y) == 0) return true;
  return false;
}

}  // namespace sm
