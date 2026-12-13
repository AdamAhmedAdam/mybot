import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import webpmux from 'node-webpmux';
const { Image: WebPImage } = webpmux;

const MAX_STICKER_BYTES = 490 * 1024; // Leave headroom under WhatsApp's 500 KB animated sticker cap

/**
 * Run a CLI binary safely via spawn (never uses a shell) and collect stdout/stderr.
 * @param {string} bin
 * @param {string[]} args
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export function runBinary(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (err?.code === 'ENOENT') {
        reject(new Error(`Required binary "${bin}" was not found in PATH.`));
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(
          new Error(`${bin} exited with code ${code}: ${stderr.trim() || stdout.trim()}`)
        );
      }
    });
  });
}

/**
 * Execute an async callback inside a freshly created temp directory and always remove it.
 * @template T
 * @param {(dirPath: string) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-bot-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Parse sticker flags (--crop/-c, --pair/-p) and optional "Pack | Author" metadata.
 * @param {string} rawText
 * @param {{ pack: string, author: string, fallbackPair?: boolean }} defaults
 */
export function parseStickerArgs(rawText, defaults) {
  let text = String(rawText || '').trim();
  let crop = false;
  let pair = Boolean(defaults?.fallbackPair);

  const tokens = text ? text.split(/\s+/) : [];
  const kept = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === '--crop' || lower === '-c') {
      crop = true;
    } else if (lower === '--pair' || lower === '-p') {
      pair = true;
    } else {
      kept.push(token);
    }
  }

  const cleaned = kept.join(' ').trim();
  let pack = defaults?.pack || 'Voice Stickers';
  let author = defaults?.author || 'WhatsApp Bot';

  if (cleaned) {
    const pipeIdx = cleaned.indexOf('|');
    if (pipeIdx !== -1) {
      const left = cleaned.slice(0, pipeIdx).trim();
      const right = cleaned.slice(pipeIdx + 1).trim();
      if (left) pack = left;
      if (right) author = right;
    } else {
      pack = cleaned;
    }
  }

  return { crop, pair, pack, author };
}

/**
 * Build a WhatsApp-compliant WebP EXIF payload buffer.
 */
export function buildStickerExifBuffer({ pack, author, emojis = ['🎙️', '✨'] }) {
  const payload = {
    'sticker-pack-id': crypto.randomUUID(),
    'sticker-pack-name': String(pack || 'Voice Stickers').slice(0, 128),
    'sticker-pack-publisher': String(author || 'WhatsApp Bot').slice(0, 128),
    emojis,
  };

  const jsonBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  const exifHeader = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, // Little-endian TIFF header
    0x08, 0x00, 0x00, 0x00, // IFD0 offset
    0x01, 0x00,             // Entry count (1)
    0x41, 0x57,             // Tag 0x5741 ('WA')
    0x07, 0x00,             // Type: UNDEFINED
    0x00, 0x00, 0x00, 0x00, // Length placeholder (bytes 14..17)
    0x16, 0x00, 0x00, 0x00, // Value offset (22)
  ]);

  exifHeader.writeUInt32LE(jsonBuffer.length, 14);
  return Buffer.concat([exifHeader, jsonBuffer]);
}

/**
 * Inject WhatsApp sticker EXIF metadata into an existing static or animated WebP buffer.
 * Uses pure-JS node-webpmux for Termux ARM64 compatibility.
 * @param {Buffer} webpBuffer
 * @param {{ pack: string, author: string, emojis?: string[] }} meta
 * @returns {Promise<Buffer>}
 */
export async function applyStickerExif(webpBuffer, meta) {
  const img = new WebPImage();
  await img.load(Buffer.from(webpBuffer));
  img.exif = buildStickerExifBuffer(meta);
  const out = await img.save(null);
  return Buffer.from(out);
}

/**
 * Inspect media duration and available streams via ffprobe.
 * @param {string} filePath
 * @returns {Promise<{ duration: number, hasAudio: boolean, hasVideo: boolean }>}
 */
export async function probeMedia(filePath) {
  const { stdout } = await runBinary('ffprobe', [
    '-v',
    'error',
    '-show_format',
    '-show_streams',
    '-of',
    'json',
    filePath,
  ]);

  const parsed = JSON.parse(stdout || '{}');
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const hasAudio = streams.some((s) => s.codec_type === 'audio');
  const hasVideo = streams.some((s) => s.codec_type === 'video');

  const rawDuration = Number(
    parsed.format?.duration ||
      streams.find((s) => Number.isFinite(Number(s.duration)))?.duration ||
      0
  );
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;

  return { duration, hasAudio, hasVideo };
}

function buildSquareFilter(crop, fps = null) {
  const core = crop
    ? 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba'
    : 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';

  return fps ? `fps=${fps},${core}` : core;
}

/**
 * Convert a static image file into a 512x512 WebP sticker buffer with EXIF metadata.
 */
export async function imageToWebp(inputPath, { crop = false, pack, author, emojis } = {}) {
  return withTempDir(async (dir) => {
    const outPath = path.join(dir, 'sticker.webp');
    await runBinary('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-vf',
      buildSquareFilter(crop),
      '-vcodec',
      'libwebp',
      '-lossless',
      '0',
      '-q:v',
      '75',
      '-preset',
      'picture',
      '-an',
      outPath,
    ]);

    const raw = await fs.readFile(outPath);
    return applyStickerExif(raw, { pack, author, emojis });
  });
}

/**
 * Convert a video/GIF file into a 512x512 animated WebP buffer under WhatsApp's 500 KB limit.
 */
export async function videoToAnimatedWebp(
  inputPath,
  { maxSec = 6, crop = false, pack, author, emojis } = {}
) {
  return withTempDir(async (dir) => {
    const outPath = path.join(dir, 'animated.webp');
    const safeDuration = Math.max(1, Number(maxSec) || 6);

    const presets = [
      { fps: 15, quality: 55, duration: safeDuration },
      { fps: 12, quality: 42, duration: safeDuration },
      { fps: 10, quality: 30, duration: safeDuration },
      { fps: 8, quality: 20, duration: Math.min(safeDuration, 4) },
    ];

    let finalTagged = null;

    for (const preset of presets) {
      await runBinary('ffmpeg', [
        '-y',
        '-i',
        inputPath,
        '-t',
        String(preset.duration),
        '-vf',
        buildSquareFilter(crop, preset.fps),
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-compression_level',
        '6',
        '-q:v',
        String(preset.quality),
        '-loop',
        '0',
        '-preset',
        'default',
        '-an',
        outPath,
      ]);

      const raw = await fs.readFile(outPath);
      const tagged = await applyStickerExif(raw, { pack, author, emojis });
      finalTagged = tagged;

      if (tagged.length <= MAX_STICKER_BYTES) {
        return { buffer: tagged, duration: preset.duration, compressed: true };
      }
    }

    return { buffer: finalTagged, duration: presets.at(-1).duration, compressed: false };
  });
}

/**
 * Extract and transcode audio from a video file into Ogg/Opus for WhatsApp sound stickers / PTT.
 */
export async function videoToOpusOgg(inputPath, { maxSec = 6 } = {}) {
  return withTempDir(async (dir) => {
    const outPath = path.join(dir, 'audio.ogg');
    const safeDuration = Math.max(1, Number(maxSec) || 6);

    await runBinary('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-t',
      String(safeDuration),
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '64k',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-application',
      'voip',
      '-f',
      'ogg',
      outPath,
    ]);

    return fs.readFile(outPath);
  });
}
