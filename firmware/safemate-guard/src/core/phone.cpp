#include "phone.h"

#include <string.h>

namespace sm {

bool normalizeBdPhone(const char* in, char* out) {
  if (!in) return false;
  char digits[24];
  size_t n = 0;
  bool plus = false;
  for (const char* p = in; *p; ++p) {
    if (*p == ' ' || *p == '-' || *p == '(' || *p == ')') continue;
    if (*p == '+' && n == 0 && !plus) {
      plus = true;
      continue;
    }
    if (*p < '0' || *p > '9') return false;
    if (n >= sizeof(digits) - 1) return false;
    digits[n++] = *p;
  }
  digits[n] = '\0';
  const char* local = digits;  // must end up as 01XXXXXXXXX
  if (n == 13 && strncmp(digits, "88", 2) == 0) local = digits + 2;
  else if (n != 11 || plus) return false;  // "+01..." is not valid
  if (strlen(local) != 11 || local[0] != '0' || local[1] != '1' || local[2] < '3') return false;
  out[0] = '+';
  out[1] = '8';
  out[2] = '8';
  memcpy(out + 3, local, 11);
  out[14] = '\0';
  return true;
}

}  // namespace sm
