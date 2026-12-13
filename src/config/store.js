import fs from 'node:fs/promises';
import path from 'node:path';

export const VALID_MODES = Object.freeze(['public', 'private', 'groups', 'dms']);

/**
 * Normalize a phone number or JID into bare digits (empty string if invalid).
 * @param {string} value
 * @returns {string}
 */
export function normalizeDigits(value) {
  if (!value || typeof value !== 'string') return '';
  const base = value.split('@')[0].split(':')[0];
  const digits = base.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : '';
}

function parseOwnersList(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  const set = new Set();
  for (const item of items) {
    const digits = normalizeDigits(String(item));
    if (digits) set.add(digits);
  }
  return [...set];
}

function resolveInitialMode(raw) {
  const normalized = String(raw || 'public').trim().toLowerCase();
  return VALID_MODES.includes(normalized) ? normalized : 'public';
}

function parsePositiveInt(raw, fallback) {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

/**
 * Create an atomic JSON config store persisted under `<dataDir>/config.json`.
 * @param {object} [options]
 * @param {string} [options.dataDir]
 * @param {NodeJS.ProcessEnv} [options.env]
 */
export function createConfigStore({ dataDir = './data', env = process.env } = {}) {
  const resolvedDir = path.resolve(dataDir);
  const configPath = path.join(resolvedDir, 'config.json');

  const envDefaults = {
    prefix: String(env.BOT_PREFIX || '.').trim() || '.',
    mode: resolveInitialMode(env.BOT_MODE),
    owners: parseOwnersList(env.OWNER_NUMBERS),
    stickerPack: String(env.STICKER_PACK || 'Voice Stickers').trim() || 'Voice Stickers',
    stickerAuthor: String(env.STICKER_AUTHOR || 'WhatsApp Bot').trim() || 'WhatsApp Bot',
    voiceStickerMaxSec: parsePositiveInt(env.VOICE_STICKER_MAX_SEC, 6),
    mediaCooldownMs: parsePositiveInt(env.MEDIA_COOLDOWN_SEC, 3) * 1000,
    soundStickerFallbackPair: String(env.SOUND_STICKER_FALLBACK || '').toLowerCase() === 'true',
    viewOnceRevealEnabled: String(env.VIEWONCE_REVEAL_ENABLED ?? 'true').toLowerCase() !== 'false',
    viewOnceRevealEmoji: String(env.VIEWONCE_REVEAL_EMOJI || '👍').trim() || '👍',
  };

  let state = { ...envDefaults, owners: [...envDefaults.owners] };

  async function save(nextState) {
    await fs.mkdir(resolvedDir, { recursive: true });
    const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = `${JSON.stringify(nextState, null, 2)}\n`;
    await fs.writeFile(tmpPath, serialized, 'utf8');
    await fs.rename(tmpPath, configPath);
  }

  async function load() {
    try {
      const raw = await fs.readFile(configPath, 'utf8');
      const parsed = JSON.parse(raw);
      const mergedOwners = new Set([
        ...envDefaults.owners,
        ...parseOwnersList(parsed.owners),
      ]);

      state = {
        prefix: typeof parsed.prefix === 'string' && parsed.prefix.trim()
          ? parsed.prefix.trim()
          : envDefaults.prefix,
        mode: VALID_MODES.includes(parsed.mode) ? parsed.mode : envDefaults.mode,
        owners: [...mergedOwners],
        stickerPack: typeof parsed.stickerPack === 'string' && parsed.stickerPack.trim()
          ? parsed.stickerPack.trim()
          : envDefaults.stickerPack,
        stickerAuthor: typeof parsed.stickerAuthor === 'string' && parsed.stickerAuthor.trim()
          ? parsed.stickerAuthor.trim()
          : envDefaults.stickerAuthor,
        voiceStickerMaxSec: parsePositiveInt(
          parsed.voiceStickerMaxSec,
          envDefaults.voiceStickerMaxSec
        ),
        mediaCooldownMs: Number.isFinite(Number(parsed.mediaCooldownMs))
          ? Math.max(0, Number(parsed.mediaCooldownMs))
          : envDefaults.mediaCooldownMs,
        soundStickerFallbackPair: typeof parsed.soundStickerFallbackPair === 'boolean'
          ? parsed.soundStickerFallbackPair
          : envDefaults.soundStickerFallbackPair,
        viewOnceRevealEnabled: typeof parsed.viewOnceRevealEnabled === 'boolean'
          ? parsed.viewOnceRevealEnabled
          : envDefaults.viewOnceRevealEnabled,
        viewOnceRevealEmoji:
          typeof parsed.viewOnceRevealEmoji === 'string' && parsed.viewOnceRevealEmoji.trim()
            ? parsed.viewOnceRevealEmoji.trim()
            : envDefaults.viewOnceRevealEmoji,
      };
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn(`[config] Could not read ${configPath}; using defaults (${err.message}).`);
      }
      state = { ...envDefaults, owners: [...envDefaults.owners] };
      await save(state);
    }
    return get();
  }

  function get() {
    return { ...state, owners: [...state.owners] };
  }

  async function setPrefix(newPrefix) {
    const cleaned = String(newPrefix || '').trim();
    if (!cleaned || cleaned.length > 5 || /\s/.test(cleaned)) {
      throw new Error('Prefix must be 1 to 5 non-whitespace characters.');
    }
    state = { ...state, prefix: cleaned };
    await save(state);
    return get();
  }

  async function setMode(newMode) {
    const normalized = String(newMode || '').trim().toLowerCase();
    if (!VALID_MODES.includes(normalized)) {
      throw new Error(`Invalid mode "${newMode}". Choose: ${VALID_MODES.join(', ')}.`);
    }
    state = { ...state, mode: normalized };
    await save(state);
    return get();
  }

  async function addOwner(input) {
    const digits = normalizeDigits(input);
    if (!digits) {
      throw new Error('Provide a valid international phone number (digits only, 7-15 digits).');
    }
    if (state.owners.includes(digits)) {
      return { added: false, digits, config: get() };
    }
    state = { ...state, owners: [...state.owners, digits] };
    await save(state);
    return { added: true, digits, config: get() };
  }

  async function removeOwner(input) {
    const digits = normalizeDigits(input);
    if (!digits) {
      throw new Error('Provide a valid international phone number (digits only, 7-15 digits).');
    }
    const existed = state.owners.includes(digits);
    state = { ...state, owners: state.owners.filter((o) => o !== digits) };
    if (existed) await save(state);
    return { removed: existed, digits, config: get() };
  }

  async function setViewOnceReveal({ enabled, emoji } = {}) {
    const next = { ...state };
    if (typeof enabled === 'boolean') {
      next.viewOnceRevealEnabled = enabled;
    }
    if (typeof emoji === 'string') {
      const cleaned = emoji.trim();
      if (!cleaned) {
        throw new Error('Reaction emoji cannot be empty.');
      }
      next.viewOnceRevealEmoji = cleaned;
    }
    state = next;
    await save(state);
    return get();
  }

  return {
    configPath,
    load,
    get,
    setPrefix,
    setMode,
    addOwner,
    removeOwner,
    setViewOnceReveal,
  };
}
