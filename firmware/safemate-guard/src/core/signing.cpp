#include "signing.h"

#include <stdint.h>

#if defined(ESP_PLATFORM)
#include "mbedtls/md.h"
#else
#include <openssl/hmac.h>
#include <openssl/sha.h>
#endif

namespace sm {

static std::string hex(const uint8_t* b, size_t n) {
  static const char* h = "0123456789abcdef";
  std::string s;
  s.reserve(n * 2);
  for (size_t i = 0; i < n; ++i) {
    s += h[b[i] >> 4];
    s += h[b[i] & 15];
  }
  return s;
}

std::string sha256Hex(const std::string& data) {
  uint8_t out[32];
#if defined(ESP_PLATFORM)
  mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const unsigned char*)data.data(), data.size(), out);
#else
  SHA256((const unsigned char*)data.data(), data.size(), out);
#endif
  return hex(out, 32);
}

std::string hmacSha256Hex(const std::string& key, const std::string& msg) {
  uint8_t out[32];
#if defined(ESP_PLATFORM)
  mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const unsigned char*)key.data(), key.size(),
                  (const unsigned char*)msg.data(), msg.size(), out);
#else
  unsigned int len = 0;
  HMAC(EVP_sha256(), key.data(), (int)key.size(), (const unsigned char*)msg.data(), msg.size(), out, &len);
#endif
  return hex(out, 32);
}

std::string canonicalRequest(const char* method, const std::string& path, const std::string& ts,
                             const std::string& nonce, const std::string& body) {
  return std::string(method) + "\n" + path + "\n" + ts + "\n" + nonce + "\n" + sha256Hex(body);
}

std::string signRequest(const std::string& secret, const char* method, const std::string& path,
                        const std::string& ts, const std::string& nonce, const std::string& body) {
  return hmacSha256Hex(secret, canonicalRequest(method, path, ts, nonce, body));
}

}  // namespace sm
