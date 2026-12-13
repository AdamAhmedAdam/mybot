import 'dotenv/config';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Enable WASM compatibility mode on Android/Termux BEFORE importing Baileys
 * so whatsapp-rust-bridge avoids SIMD illegal-instruction crashes on ARM64.
 */
if (process.platform === 'android' && !process.env.WHATSAPP_RUST_BRIDGE_FORCE_COMPAT) {
  process.env.WHATSAPP_RUST_BRIDGE_FORCE_COMPAT = '1';
}

function assertNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (Number.isNaN(major) || major < 20) {
    console.error(
      `[boot] Node.js >= 20.0.0 is required (detected v${process.versions.node}).`
    );
    if (process.platform === 'android') {
      console.error('[boot] On Termux, install LTS with: pkg install -y nodejs-lts');
    }
    process.exit(1);
  }
}

async function checkMediaBinaries() {
  for (const bin of ['ffmpeg', 'ffprobe']) {
    try {
      await execFileAsync(bin, ['-version']);
    } catch {
      console.warn(`[boot] WARNING: '${bin}' was not found in PATH.`);
      if (process.platform === 'android') {
        console.warn('[boot] Install on Termux with: pkg install -y ffmpeg');
      } else {
        console.warn('[boot] Media commands (.tvs / .sticker) require FFmpeg + FFprobe.');
      }
    }
  }
}

assertNodeVersion();
await checkMediaBinaries();

const { startBot } = await import('./src/bot.js');

try {
  await startBot();
} catch (err) {
  console.error('[boot] Fatal startup error:', err);
  process.exit(1);
}
