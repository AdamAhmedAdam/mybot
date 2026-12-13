import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { createConfigStore } from './config/store.js';
import { resolvePairingPlan, triggerPairingCode } from './auth/pairing.js';
import { createCommandRegistry } from './handlers/commandLoader.js';
import { createMessageHandler } from './handlers/messageHandler.js';
import { createViewOnceCache, createViewOnceReactionHandler } from './utils/viewOnceReveal.js';

const MAX_CACHE_SIZE = 500;

function createBoundedMessageCache() {
  const cache = new Map();

  function set(key, message) {
    if (!key?.id || !message) return;
    const cacheKey = `${key.remoteJid || ''}:${key.id}`;
    if (cache.has(cacheKey)) cache.delete(cacheKey);
    cache.set(cacheKey, message);
    if (cache.size > MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
  }

  function get(key) {
    if (!key?.id) return undefined;
    return cache.get(`${key.remoteJid || ''}:${key.id}`);
  }

  return { set, get };
}

/**
 * Boot the WhatsApp bot socket, persistent store, command loader, and event handlers.
 */
export async function startBot() {
  const authDir = path.resolve(process.env.AUTH_DIR || './auth_info');
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  const commandsDir = path.resolve('./src/commands');
  const logLevel = process.env.LOG_LEVEL || 'warn';
  const logger = pino({ level: logLevel });

  const configStore = createConfigStore({ dataDir, env: process.env });
  await configStore.load();

  const viewOnceCache = createViewOnceCache({ dataDir });
  await viewOnceCache.load();

  const commandRegistry = createCommandRegistry(commandsDir);
  const loadedCount = await commandRegistry.reload();
  console.log(`[commands] Loaded ${loadedCount} commands from ${commandsDir}`);

  const messageCache = createBoundedMessageCache();
  const pairingState = { requested: false, plan: null };
  const botStartedAt = Date.now();
  let reconnectAttempts = 0;
  let activeSock = null;
  let shuttingDown = false;

  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  if (!state.creds.registered) {
    pairingState.plan = await resolvePairingPlan(process.env);
  }

  const { version, isLatest } = await fetchLatestBaileysVersion().catch((err) => {
    console.warn(`[baileys] Could not fetch latest WA version (${err.message}); using bundled version.`);
    return { version: undefined, isLatest: false };
  });
  if (version) {
    console.log(`[baileys] Using WA v${version.join('.')} (latest: ${isLatest})`);
  }

  async function connect() {
    if (shuttingDown) return;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      getMessage: async (key) => messageCache.get(key),
    });

    activeSock = sock;
    sock.ev.on('creds.update', saveCreds);

    const onMessagesUpsert = createMessageHandler({
      sock,
      configStore,
      commandRegistry,
      cacheMessage: messageCache.set,
      viewOnceCache,
      startedAt: botStartedAt,
    });

    const viewOnceReactionHandler = createViewOnceReactionHandler({
      sock,
      configStore,
      viewOnceCache,
      messageCache,
    });

    sock.ev.on('messages.upsert', async (event) => {
      await viewOnceReactionHandler.onUpsert(event);
      await onMessagesUpsert(event);
    });

    sock.ev.on('messages.reaction', async (reactions) => {
      await viewOnceReactionHandler.onReaction(reactions);
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && pairingState.plan?.method === 'qr' && !sock.authState.creds.registered) {
        console.log('\nScan this QR code in WhatsApp -> Linked Devices:');
        qrcode.generate(qr, { small: true });
      }

      if (
        (connection === 'connecting' || qr) &&
        pairingState.plan?.method === 'code' &&
        !sock.authState.creds.registered
      ) {
        triggerPairingCode(sock, pairingState.plan, pairingState).catch((err) => {
          console.error('[auth] Pairing trigger error:', err);
        });
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        pairingState.requested = true;
        const cfg = configStore.get();
        const userId = sock.user?.id || 'unknown';
        console.log(
          `[bot] Connected as ${userId} | prefix="${cfg.prefix}" | mode="${cfg.mode}"`
        );
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reasonText = lastDisconnect?.error?.message || 'unknown reason';

        if (statusCode === DisconnectReason.loggedOut) {
          console.error(
            '[bot] Logged out from WhatsApp. Delete auth_info/ and restart to re-pair.'
          );
          process.exit(42);
        }

        if (shuttingDown) return;

        reconnectAttempts += 1;
        const delayMs =
          statusCode === DisconnectReason.restartRequired
            ? 1000
            : Math.min(30000, 1500 * Math.pow(1.5, Math.min(reconnectAttempts, 8)));

        console.warn(
          `[bot] Connection closed (status=${statusCode ?? 'n/a'}: ${reasonText}). Reconnecting in ${Math.round(delayMs)}ms...`
        );

        setTimeout(() => {
          connect().catch((err) => {
            console.error('[bot] Reconnect error:', err);
          });
        }, delayMs);
      }
    });
  }

  function handleShutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[bot] Received ${signal}, shutting down cleanly...`);
    try {
      activeSock?.end?.(undefined);
    } catch {
      // Ignore socket close error during shutdown
    }
    process.exit(0);
  }

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));

  await connect();
}
