import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

function assertNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (Number.isNaN(major) || major < 20) {
    console.error(`[boot] Node.js >= 20.0.0 is required (detected v${process.versions.node}).`);
    if (process.platform === 'android') {
      console.error('[boot] On Termux, install LTS with: pkg install -y nodejs-lts');
    }
    process.exit(1);
  }
}

function ensureEnvFile() {
  if (!fs.existsSync('.env') && fs.existsSync('.env.example')) {
    fs.copyFileSync('.env.example', '.env');
    console.log('[boot] Created .env from .env.example');
  }
}

function runNpmInstall() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.resolve(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const npmCli = candidates.find((p) => fs.existsSync(p));

  const res = npmCli
    ? spawnSync(process.execPath, [npmCli, 'install', '--no-audit', '--no-fund'], { stdio: 'inherit' })
    : spawnSync(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        ['install', '--no-audit', '--no-fund'],
        { stdio: 'inherit', shell: process.platform === 'win32' }
      );

  if (res.status !== 0) {
    console.error('[boot] Automatic npm install failed. Please run "npm install" manually.');
    process.exit(1);
  }
}

function ensureDependencies() {
  try {
    require.resolve('dotenv/config');
    require.resolve('baileys');
  } catch {
    console.log('[boot] First-time setup: installing Node.js dependencies...');
    runNpmInstall();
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
ensureEnvFile();
ensureDependencies();

await import('dotenv/config');

/**
 * Enable WASM compatibility mode on Android/Termux BEFORE importing Baileys
 * so whatsapp-rust-bridge avoids SIMD illegal-instruction crashes on ARM64.
 */
if (process.platform === 'android' && !process.env.WHATSAPP_RUST_BRIDGE_FORCE_COMPAT) {
  process.env.WHATSAPP_RUST_BRIDGE_FORCE_COMPAT = '1';
}

await checkMediaBinaries();

const { startBot } = await import('./src/bot.js');

try {
  await startBot();
} catch (err) {
  console.error('[boot] Fatal startup error:', err);
  process.exit(1);
}