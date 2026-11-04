#!/bin/sh
# Builds and runs the firmware logic tests on this computer (needs g++ and OpenSSL headers).
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
core="$here/../safemate-guard/src/core"
out="${TMPDIR:-/tmp}/safemate-firmware-tests"
g++ -std=c++17 -Wall -Wextra -Werror -O1 -I"$core" "$core"/*.cpp "$here/test_core.cpp" -lcrypto -o "$out"
"$out"
