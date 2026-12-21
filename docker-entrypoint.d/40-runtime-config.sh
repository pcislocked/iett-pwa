#!/bin/sh
set -eu

OUT_FILE="/usr/share/nginx/html/runtime-config.js"
RAW_KEY="${CARTO_API_KEY:-}"

# Strip control characters/newlines and JSON-escape backslash and double quote safely
CLEAN_KEY="$(printf '%s' "$RAW_KEY" | tr -d '\000-\037\177' | sed 's/\\/\\\\/g; s/"/\\"/g')"

if [ -n "$CLEAN_KEY" ]; then
  printf 'window.__RUNTIME_CONFIG__ = {"cartoApiKey": "%s"};\nwindow.dispatchEvent(new Event("iett:runtime-config"));\n' "$CLEAN_KEY" > "$OUT_FILE"
else
  printf 'window.__RUNTIME_CONFIG__ = {};\nwindow.dispatchEvent(new Event("iett:runtime-config"));\n' > "$OUT_FILE"
fi

# Optionally inject shared internal proxy token for iett-middle (always overwrites/strips
# any client-supplied X-IETT-Internal-Token header before proxying to iett-middle:8000).
SNIPPET_DIR="/etc/nginx/snippets"
TOKEN_FILE="${SNIPPET_DIR}/iett-internal-token.conf"
mkdir -p "$SNIPPET_DIR"
RAW_TOKEN="${INTERNAL_API_TOKEN:-}"
CLEAN_TOKEN="$(printf '%s' "$RAW_TOKEN" | tr -d '\000-\037\177' | sed 's/\\/\\\\/g; s/"/\\"/g')"
printf 'proxy_set_header X-IETT-Internal-Token "%s";\n' "$CLEAN_TOKEN" > "$TOKEN_FILE"
