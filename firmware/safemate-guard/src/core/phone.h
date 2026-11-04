#pragma once
// Bangladeshi mobile numbers, same rule as the server (packages/shared/src/phone.ts):
// 01XXXXXXXXX, 8801XXXXXXXXX or +8801XXXXXXXXX (operator digit 3-9) -> "+8801XXXXXXXXX".
#include <stddef.h>

namespace sm {

constexpr size_t kPhoneLen = 15;  // "+8801XXXXXXXXX" + '\0'

// Writes the normalised number to `out` (at least kPhoneLen bytes). Spaces and dashes are ignored.
bool normalizeBdPhone(const char* in, char* out);

}  // namespace sm
