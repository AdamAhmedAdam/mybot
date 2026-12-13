# WhatsApp Voice-Sticker & View-Once Bot (Baileys v7 + Termux Ready)

A modular Node.js WhatsApp bot powered by **Baileys v7** with:
- **Custom 8-character Pairing Code** login (or interactive/QR fallback)
- **Voice Stickers** (`.tovoicesticker` / `.tvs`) converting replied videos into animated WebP stickers with embedded Ogg/Opus audio (plus `--crop`, `Pack | Author`, and `--pair` fallback)
- **Standard Stickers & Metadata Editing** (`.sticker` / `.s`, `.steal`)
- **Native View-Once Text** (`.toviewoncet` / `.tvt`) with reply quoting and automatic trigger-message cleanup
- **View-Once Reveal on `👍` Reaction** (react with the yellow thumbs-up `👍` or reply `.vv`/`.reveal` to send View-Once images/videos/audio/text directly to the bot owner's DM)
- **Dynamic Admin Controls** (`.setprefix`, `.mode public|private|groups|dms`, `.info`, `.help`, `.owner`, `.reload`)
- **Drop-In Extensible Commands** in `src/commands/`
- **Termux ARM64 Ready** (pure-JS `node-webpmux` + `ffmpeg`, zero `sharp`/`node-gyp` C++ addons, automatic `WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1`)

---

## Requirements

See [requirements.txt](./requirements.txt) and [REQUIREMENTS.md](./REQUIREMENTS.md) for the complete list.

- **Node.js `>= 20.0.0`**
- **FFmpeg & FFprobe** (compiled with `libwebp` and `libopus`)
- **Git**

---

## Quick Start (Termux on Android)

```bash
git clone <your-repo-or-copy-folder> && cd agyProjects
bash scripts/setup-termux.sh
bash scripts/start-termux.sh
```

On first launch, follow the terminal prompt:
1. Choose **1 (Pairing Code)**.
2. Enter your international WhatsApp phone number **without `+` or spaces** (e.g., `201012345678`).
3. Enter your desired **8-character alphanumeric pairing code** (e.g., `MYBOT123`), or press Enter to auto-generate one.
4. On your phone: **WhatsApp -> Settings -> Linked Devices -> Link a Device -> Link with phone number instead** and enter the code.

> **Termux Tips:**
> - `scripts/start-termux.sh` exports `WHATSAPP_RUST_BRIDGE_FORCE_COMPAT=1` to avoid WASM SIMD crashes on Android CPUs, enables `termux-wake-lock` (if `termux-api` is installed), and auto-restarts on transient disconnects.
> - You can also pre-fill `PAIR_PHONE` and `PAIR_CUSTOM_CODE` inside `.env` for non-interactive startup.

---

## Quick Start (Windows / Linux / macOS)

```bash
cp .env.example .env
npm install
npm start
```

---

## Commands

| Command | Aliases | Access | Description |
| :--- | :--- | :--- | :--- |
| `.tovoicesticker` | `.tvs` | Public (per mode) | Reply to (or caption) a video to convert into a voice sticker. Supports `--crop`, `--pair`, and `Pack \| Author`. |
| `.sticker` | `.s` | Public (per mode) | Convert a replied/captioned photo, GIF, or video into a sticker (`--crop`, `Pack \| Author`). |
| `.steal` | `.take`, `.rename` | Public (per mode) | Re-tag a replied sticker with `Pack \| Author`. |
| `.toviewoncet` | `.tvt` | Public (per mode) | Send a native View-Once Text message (`.tvt secret` or reply to text) and auto-delete the trigger when allowed. |
| `.reveal` | `.vv`, `.rvo` | Owner only | Reply to a View-Once message to send it to owner DM (`--here` for current chat), or toggle `👍` auto-reveal (`on`/`off`/`emoji`/`status`). |
| `.info` | `.botinfo`, `.status` | Public (per mode) | Show uptime, prefix, mode, memory usage, and environment details. |
| `.help` | `.menu`, `.commands` | Public (per mode) | List all commands or show usage for a specific command. |
| `.ping` | `.p` | Public (per mode) | Check bot latency and uptime. |
| `.setprefix` | `.prefix` | Owner only | Change command prefix dynamically (persisted in `data/config.json`). |
| `.mode` | `.setmode` | Owner only | Switch mode: `public`, `private` (owner-only), `groups`, or `dms`. |
| `.owner` | `.addowner`, `.delowner` | Owner only | List, add, or remove extra owner phone numbers. |
| `.reload` | `.rl` | Owner only | Hot-reload all commands from `src/commands/` without restarting. |

> **Client Compatibility Note:**
> - **`.tvt` (View-Once Text)** uses WhatsApp's native `viewOnceMessageV2` wrapping `extendedTextMessage`. Recipients on older/web WhatsApp builds may see an unsupported/update notice until their app supports native text view-once.
> - **`👍` View-Once Reveal / `.vv`** forwards View-Once media to the bot owner's DM when WhatsApp delivers the `mediaKey` to the linked session. If WhatsApp sends a server-side stub (`Message absent from node`), the bot notifies the owner DM cleanly.
> - **`.tvs` (Voice Sticker)** embeds an `audioMessage` inside the sticker payload. If a recipient's WhatsApp client does not play sound stickers natively, use `.tvs --pair` (or set `SOUND_STICKER_FALLBACK=true` in `.env`) to send the animated sticker + voice note pair.

---

## Adding Your Own Commands Easily

1. Copy `src/commands/_template.js` to `src/commands/mycommand.js`:
   ```js
   export default {
     name: 'greet',
     aliases: ['hello'],
     category: 'general',
     description: 'Send a custom greeting.',
     usage: 'greet [name]',
     ownerOnly: false,
     groupOnly: false,
     dmOnly: false,
     adminOnly: false,
     cooldownMs: null,
     async execute({ args, reply, react }) {
       await react('👋');
       await reply(`Hey ${args.join(' ') || 'friend'}!`);
     },
   };
   ```
2. Run `.reload` in WhatsApp (or restart the bot) — your command is immediately active and listed in `.help`!

---

## Running Automated Tests

```bash
npm test
```
