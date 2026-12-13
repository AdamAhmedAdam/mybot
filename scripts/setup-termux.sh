#!/usr/bin/env bash
set -euo pipefail

echo "=============================================="
echo " Termux Setup: WhatsApp Voice Sticker Bot"
echo "=============================================="

if command -v pkg >/dev/null 2>&1; then
  echo "[1/5] Updating Termux packages..."
  pkg update -y && pkg upgrade -y
  echo "[2/5] Installing Node.js LTS, FFmpeg, and Git..."
  pkg install -y nodejs-lts ffmpeg git
else
  echo "[1/5] 'pkg' not found; assuming non-Termux POSIX shell."
fi

echo "[3/5] Verifying tools..."
node -v
npm -v
ffmpeg -version | head -n 1
ffprobe -version | head -n 1

if ! ffmpeg -encoders 2>/dev/null | grep -q "libwebp"; then
  echo "WARNING: ffmpeg 'libwebp' encoder not detected. Animated stickers may fail."
fi
if ! ffmpeg -encoders 2>/dev/null | grep -q "libopus"; then
  echo "WARNING: ffmpeg 'libopus' encoder not detected. Voice sticker audio may fail."
fi

echo "[4/5] Installing npm dependencies..."
npm install --no-audit --no-fund

echo "[5/5] Preparing folders and .env..."
mkdir -p auth_info data
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "Created .env from .env.example."
fi

chmod +x scripts/start-termux.sh

echo ""
echo "Setup complete! Start the bot with:"
echo "  bash scripts/start-termux.sh"
