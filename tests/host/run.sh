#!/usr/bin/env bash
# 電腦上跑韌體測試：產生期望資料 → 編譯 → 執行全部 tests/host/test_*.cpp
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BUILD="$HERE/build"
mkdir -p "$BUILD"

for gen in "$HERE"/gen_*.js; do
  [ -e "$gen" ] || continue
  node "$gen"
done

CXX="${CXX:-clang++}"
FLAGS=(-std=c++17 -O1 -I"$HERE" -I"$BUILD" -I"$ROOT/firmware/ikea_clock")
if [ "$(uname)" = "Darwin" ]; then
  SDK="$(xcrun --show-sdk-path)"
  FLAGS+=(-isysroot "$SDK" -I"$SDK/usr/include/c++/v1")
fi

status=0
for src in "$HERE"/test_*.cpp; do
  name="$(basename "$src" .cpp)"
  echo "== $name"
  "$CXX" "${FLAGS[@]}" "$src" -o "$BUILD/$name"
  if ! (cd "$BUILD" && "./$name"); then
    echo "✗ $name failed"
    status=1
  fi
done
exit $status
