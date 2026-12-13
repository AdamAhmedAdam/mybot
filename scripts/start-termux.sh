#!/usr/bin/env bash
set -e

cd "$(dirname "$0")/.."

export WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1

if ! command -v node >/dev/null 2>&1 || ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[termux] Installing missing system dependencies (nodejs-lts, ffmpeg, git)..."
  pkg update -y
  pkg install -y nodejs-lts ffmpeg git
fi

if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "[termux] Created .env from .env.example"
fi

if [ ! -d node_modules ]; then
  echo "[termux] Installing Node.js packages..."
  npm install --no-audit --no-fund
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

cleanup() {
  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock || true
  fi
}
trap cleanup EXIT

echo "Starting WhatsApp bot (WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1)..."
FAST_FAILS=0

while true; do
  START_TS=$(date +%s)
  set +e
  node index.js
  EXIT_CODE=$?
  set -e
  END_TS=$(date +%s)

  if [ "$EXIT_CODE" -eq 0 ] || [ "$EXIT_CODE" -eq 42 ]; then
    echo "Bot stopped cleanly (code $EXIT_CODE)."
    break
  fi

  RUNTIME=$((END_TS - START_TS))
  if [ "$RUNTIME" -lt 4 ]; then
    FAST_FAILS=$((FAST_FAILS + 1))
    if [ "$FAST_FAILS" -ge 2 ]; then
      echo "Bot crashed immediately twice (code $EXIT_CODE). Stopping auto-restart."
      exit "$EXIT_CODE"
    fi
  else
    FAST_FAILS=0
  fi

  echo "Bot exited with code $EXIT_CODE. Restarting in 5 seconds..."
  sleep 5
done