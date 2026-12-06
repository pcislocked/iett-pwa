#!/bin/sh
set -eu

OUT_FILE="/usr/share/nginx/html/runtime-config.js"
RAW_KEY="${CARTO_API_KEY:-}"

# Strip control characters/newlines and JSON-escape backslash and double quote safely
CLEAN_KEY="$(printf '%s' "$RAW_KEY" | tr -d '\000-\037\177' | sed 's/\\/\\\\/g; s/"/\\"/g')"

if [ -n "$CLEAN_KEY" ]; then
  printf 'window.__RUNTIME_CONFIG__ = {"cartoApiKey": "%s"};\n' "$CLEAN_KEY" > "$OUT_FILE"
else
  printf 'window.__RUNTIME_CONFIG__ = {};\n' > "$OUT_FILE"
fi
