# Requirements & Setup Guide

This bot is built to avoid native C++ addons (`sharp`, `canvas`, `better-sqlite3`) so it installs cleanly on **Termux (Android ARM64)** as well as Windows, Linux, and macOS.

## 1. System Dependencies

| Requirement | Purpose | Termux Install | Windows / Linux |
| :--- | :--- | :--- | :--- |
| **Node.js >= 20.0.0** | ESM runtime for Baileys v7 | `pkg install nodejs-lts` | [nodejs.org](https://nodejs.org/) (LTS) |
| **FFmpeg + FFprobe** | Video → animated WebP (`libwebp`) & Ogg/Opus (`libopus`) | `pkg install ffmpeg` | `winget install Gyan.FFmpeg` / `apt install ffmpeg` |
| **Git** | Package git resolution & updates | `pkg install git` | `winget install Git.Git` / `apt install git` |
| **Termux API** *(optional)* | Prevents Android sleep (`termux-wake-lock`) | `pkg install termux-api` | N/A |

Verify FFmpeg encoders include `libwebp` and `libopus`:
```bash
ffmpeg -encoders | grep -E "libwebp|libopus"
```

## 2. Node.js Packages (`package.json`)

| Package | Purpose |
| :--- | :--- |
| `baileys` (`^7.2.1`) | Official WhiskeySockets WhatsApp Web v7 ESM library |
| `@hapi/boom` | WebSocket disconnect error/status code inspection |
| `dotenv` | Loads `.env` environment settings |
| `node-webpmux` | Pure-JS WebP EXIF chunk reader/writer for sticker pack metadata |
| `pino` | Lightweight structured logging |
| `protobufjs` | Pure-JS protobuf wire fallback for Sound Sticker fields (`26` / `134`) |
| `qrcode-terminal` | Optional terminal QR code fallback if you skip Pairing Code |

## 3. Termux Environment Note

Baileys v7 uses `whatsapp-rust-bridge` (WebAssembly). On some Android/Termux CPUs, WASM SIMD can crash unless compatibility mode is enabled:

```bash
export WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1
```

Both `index.js` (auto-detected on `android`) and `scripts/start-termux.sh` set this automatically before Baileys loads.
