#pragma once
// Request signing for the SafeMate device API (docs/DEVICE_API.md, section 1):
//   canonical = METHOD \n PATH \n TIMESTAMP \n NONCE \n hex(sha256(BODY))
//   signature = hex(HMAC-SHA256(deviceSecret, canonical))
// Uses mbedtls on the ESP32 and OpenSSL in the host tests.
#include <string>

namespace sm {

std::string sha256Hex(const std::string& data);
std::string hmacSha256Hex(const std::string& key, const std::string& msg);
std::string canonicalRequest(const char* method, const std::string& path, const std::string& ts,
                             const std::string& nonce, const std::string& body);
std::string signRequest(const std::string& secret, const char* method, const std::string& path,
                        const std::string& ts, const std::string& nonce, const std::string& body);

}  // namespace sm
