#!/usr/bin/env bash
set -u

export WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1

WAKE_LOCK_ACTIVE=0
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock && WAKE_LOCK_ACTIVE=1
fi

cleanup() {
  echo ""
  echo "Stopping WhatsApp bot..."
  if [ "$WAKE_LOCK_ACTIVE" -eq 1 ] && command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock || true
  fi
  exit 0
}

trap cleanup SIGINT SIGTERM

echo "Starting WhatsApp bot (WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=$WHATSAPP_RUST_BRIDGE_FORCE_COMPAT)..."

while true; do
  node index.js
  EXIT_CODE=$?

  if [ "$EXIT_CODE" -eq 0 ]; then
    echo "Bot exited cleanly (code 0)."
    break
  elif [ "$EXIT_CODE" -eq 42 ]; then
    echo "Session logged out (code 42). Delete auth_info/ and re-run to pair again."
    break
  fi

  echo "Bot exited with code $EXIT_CODE. Restarting in 5 seconds..."
  sleep 5
done

if [ "$WAKE_LOCK_ACTIVE" -eq 1 ] && command -v termux-wake-unlock >/dev/null 2>&1; then
  termux-wake-unlock || true
fi
