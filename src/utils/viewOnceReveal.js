import fs from 'node:fs/promises';
import path from 'node:path';
import { jidNormalizedUser, proto } from 'baileys';
import { isGroupJid, isOwner, stripDevice } from './jid.js';
import { downloadMediaBuffer } from './waMedia.js';

const DEDUPE_TTL_MS = 20_000;

function stripOuterNonViewOnceWrappers(rawMessage) {
  let current = rawMessage;
  for (let i = 0; i < 4 && current && typeof current === 'object'; i += 1) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.editedMessage?.message?.protocolMessage?.editedMessage) {
      current = current.editedMessage.message.protocolMessage.editedMessage;
    } else {
      break;
    }
  }
  return current || null;
}

/**
 * Inspect a WhatsApp message and extract its inner View-Once payload if it is View-Once.
 * Returns null if the message is not View-Once.
 */
export function extractViewOnceContent(rawMessage) {
  const outer = stripOuterNonViewOnceWrappers(rawMessage);
  if (!outer) return null;

  let inner = null;
  if (outer.viewOnceMessage?.message) {
    inner = outer.viewOnceMessage.message;
  } else if (outer.viewOnceMessageV2?.message) {
    inner = outer.viewOnceMessageV2.message;
  } else if (outer.viewOnceMessageV2Extension?.message) {
    inner = outer.viewOnceMessageV2Extension.message;
  } else if (
    outer.imageMessage?.viewOnce ||
    outer.videoMessage?.viewOnce ||
    outer.audioMessage?.viewOnce
  ) {
    inner = outer;
  }

  if (!inner || typeof inner !== 'object') return null;

  if (inner.imageMessage) {
    return { mediaType: 'imageMessage', content: inner.imageMessage, innerMessage: inner };
  }
  if (inner.videoMessage) {
    return { mediaType: 'videoMessage', content: inner.videoMessage, innerMessage: inner };
  }
  if (inner.audioMessage) {
    return { mediaType: 'audioMessage', content: inner.audioMessage, innerMessage: inner };
  }
  if (inner.extendedTextMessage) {
    return {
      mediaType: 'extendedTextMessage',
      content: inner.extendedTextMessage,
      innerMessage: inner,
    };
  }
  if (typeof inner.conversation === 'string') {
    return {
      mediaType: 'conversation',
      content: { text: inner.conversation },
      innerMessage: inner,
    };
  }

  return null;
}

function hasUsableMediaPayload(content) {
  if (!content || typeof content !== 'object') return false;
  const key = content.mediaKey;
  const hasKey = Boolean(key && (key.length > 0 || (typeof key === 'string' && key.length > 0)));
  const hasLocation = Boolean(content.url || content.directPath);
  return hasKey && hasLocation;
}

/**
 * Create a bounded LRU + atomic JSON cache for incoming View-Once messages so
 * reacting later (even after a Termux restart) preserves decryption mediaKey bytes.
 */
export function createViewOnceCache({
  dataDir = './data',
  maxEntries = 200,
  waProto = proto,
} = {}) {
  const resolvedDir = path.resolve(dataDir);
  const cachePath = path.join(resolvedDir, 'viewonce-cache.json');
  const entries = new Map(); // compositeKey -> record
  const idIndex = new Map(); // msgId -> compositeKey
  let writeQueue = Promise.resolve();

  function compositeKey(key) {
    return `${stripDevice(key?.remoteJid || '')}:${key?.id || ''}`;
  }

  function decodeMessage(record) {
    if (record.messageB64 && waProto?.Message?.decode) {
      return waProto.Message.decode(Buffer.from(record.messageB64, 'base64'));
    }
    return record.messageJson || null;
  }

  function encodeMessage(message) {
    if (waProto?.Message?.encode && waProto?.Message?.fromObject) {
      try {
        const msgObj = waProto.Message.fromObject(message);
        const bytes = waProto.Message.encode(msgObj).finish();
        return { messageB64: Buffer.from(bytes).toString('base64') };
      } catch {
        // Fallback for mock plain objects in tests
      }
    }
    return { messageJson: message };
  }

  function scheduleSave() {
    const snapshot = [...entries.values()];
    writeQueue = writeQueue
      .then(async () => {
        await fs.mkdir(resolvedDir, { recursive: true });
        const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmpPath, JSON.stringify(snapshot), 'utf8');
        await fs.rename(tmpPath, cachePath);
      })
      .catch(() => {});
    return writeQueue;
  }

  async function load() {
    try {
      const raw = await fs.readFile(cachePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const rec of parsed.slice(-maxEntries)) {
          if (!rec?.key?.id) continue;
          const ck = compositeKey(rec.key);
          entries.set(ck, rec);
          idIndex.set(rec.key.id, ck);
        }
      }
    } catch {
      // Cache file doesn't exist yet or is empty
    }
  }

  async function remember(msg) {
    if (!msg?.key?.id || !msg?.message) return false;
    if (!extractViewOnceContent(msg.message)) return false;

    const ck = compositeKey(msg.key);
    const encoded = encodeMessage(msg.message);
    const record = {
      key: {
        remoteJid: msg.key.remoteJid,
        id: msg.key.id,
        fromMe: Boolean(msg.key.fromMe),
        participant: msg.key.participant || undefined,
        participantAlt: msg.key.participantAlt || undefined,
      },
      ...encoded,
      storedAt: Date.now(),
    };

    if (entries.has(ck)) entries.delete(ck);
    entries.set(ck, record);
    idIndex.set(msg.key.id, ck);

    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      const oldestRec = entries.get(oldestKey);
      entries.delete(oldestKey);
      if (oldestRec?.key?.id && idIndex.get(oldestRec.key.id) === oldestKey) {
        idIndex.delete(oldestRec.key.id);
      }
    }

    await scheduleSave();
    return true;
  }

  function lookup(targetKey) {
    if (!targetKey?.id) return null;
    const ck = compositeKey(targetKey);
    const rec = entries.get(ck) || entries.get(idIndex.get(targetKey.id));
    if (!rec) return null;

    const message = decodeMessage(rec);
    if (!message) return null;
    return { key: rec.key, message };
  }

  return {
    cachePath,
    load,
    remember,
    lookup,
  };
}

function formatSenderLabel(key) {
  const raw = key?.participant || key?.remoteJid || 'unknown';
  return raw.split('@')[0].split(':')[0];
}

/**
 * Extract a View-Once message (image/video/audio/text) and forward it normally
 * to the bot owner's DM (or an explicit destination JID).
 */
export async function revealViewOnceToOwner({
  sock,
  targetMsg,
  destinationJid = null,
  trackSent = () => {},
  downloadFn = downloadMediaBuffer,
}) {
  const extracted = extractViewOnceContent(targetMsg?.message);
  if (!extracted) {
    throw new Error('Target message is not a View-Once message.');
  }

  const ownerDmJid =
    destinationJid || (sock?.user?.id ? jidNormalizedUser(sock.user.id) : '');
  if (!ownerDmJid) {
    throw new Error('Cannot determine the bot owner DM JID.');
  }

  const senderLabel = formatSenderLabel(targetMsg.key);
  const chatLabel = isGroupJid(targetMsg.key?.remoteJid)
    ? `Group (${targetMsg.key.remoteJid})`
    : `DM (${senderLabel})`;
  const originalCaption = extracted.content?.caption ? `\nCaption: ${extracted.content.caption}` : '';
  const header = `*View-Once Revealed*\n• From: +${senderLabel}\n• Chat: ${chatLabel}${originalCaption}`;

  if (
    extracted.mediaType === 'extendedTextMessage' ||
    extracted.mediaType === 'conversation'
  ) {
    const bodyText = extracted.content?.text || '';
    const sent = await sock.sendMessage(ownerDmJid, {
      text: `${header}\n\n${bodyText}`,
    });
    trackSent(sent);
    return { mediaType: extracted.mediaType, sent };
  }

  if (!hasUsableMediaPayload(extracted.content)) {
    throw new Error(
      'WhatsApp withheld the View-Once media key from this linked session (Message absent from node).'
    );
  }

  const mediaEnvelope = {
    key: targetMsg.key,
    message: { [extracted.mediaType]: extracted.content },
  };
  const buffer = await downloadFn(sock, mediaEnvelope);

  let payload;
  if (extracted.mediaType === 'imageMessage') {
    payload = { image: buffer, caption: header };
  } else if (extracted.mediaType === 'videoMessage') {
    payload = { video: buffer, caption: header };
  } else {
    payload = {
      audio: buffer,
      mimetype: extracted.content.mimetype || 'audio/ogg; codecs=opus',
      ptt: Boolean(extracted.content.ptt),
    };
  }

  const sent = await sock.sendMessage(ownerDmJid, payload);
  trackSent(sent);

  if (extracted.mediaType === 'audioMessage') {
    const note = await sock.sendMessage(ownerDmJid, { text: header }, { quoted: sent });
    trackSent(note);
  }

  return { mediaType: extracted.mediaType, sent };
}

/**
 * Create listeners for caching incoming View-Once messages and reacting to owner 👍
 * reactions to forward revealed View-Once media to the bot owner's DM.
 */
export function createViewOnceReactionHandler({
  sock,
  configStore,
  viewOnceCache,
  messageCache = null,
  trackSent = () => {},
  revealFn = revealViewOnceToOwner,
}) {
  const recentReactions = new Map();

  function isDuplicateReaction(targetId, reactorId, emoji) {
    const now = Date.now();
    for (const [k, exp] of recentReactions.entries()) {
      if (exp <= now) recentReactions.delete(k);
    }

    const dedupeKey = `${targetId}:${reactorId}:${emoji}`;
    if (recentReactions.has(dedupeKey)) return true;
    recentReactions.set(dedupeKey, now + DEDUPE_TTL_MS);
    return false;
  }

  function normalizeEmoji(val) {
    return String(val || '').replace(/\uFE0F/g, '').trim();
  }

  async function handleReactionTrigger({ targetKey, reactorKey, emoji }) {
    if (!targetKey?.id || !emoji) return false;

    const config = configStore.get();
    if (!config.viewOnceRevealEnabled) return false;
    const normalizedEmoji = normalizeEmoji(emoji);
    if (normalizedEmoji !== normalizeEmoji(config.viewOnceRevealEmoji)) return false;

    const reactorMsg = { key: reactorKey || targetKey };
    if (!isOwner(sock, reactorMsg, config)) return false;

    const reactorId = reactorKey?.fromMe
      ? (sock?.user?.id ? jidNormalizedUser(sock.user.id) : 'me')
      : stripDevice(reactorKey?.participant || reactorKey?.remoteJid || '');
    if (isDuplicateReaction(targetKey.id, reactorId, normalizedEmoji)) return false;

    const targetMsg =
      viewOnceCache.lookup(targetKey) ||
      (() => {
        const cached = messageCache?.get?.(targetKey);
        return cached ? { key: targetKey, message: cached } : null;
      })();

    if (!targetMsg || !extractViewOnceContent(targetMsg.message)) return false;

    const ownerDmJid = sock?.user?.id ? jidNormalizedUser(sock.user.id) : '';
    try {
      await revealFn({
        sock,
        targetMsg,
        destinationJid: ownerDmJid,
        trackSent,
      });
      return true;
    } catch (err) {
      if (ownerDmJid) {
        try {
          const warn = await sock.sendMessage(ownerDmJid, {
            text: `Could not reveal View-Once message (${targetKey.id}): ${err?.message || 'Unknown error.'}`,
          });
          trackSent(warn);
        } catch {
          // Ignore notification send error
        }
      }
      return false;
    }
  }

  async function onUpsert({ messages }) {
    if (!Array.isArray(messages)) return;
    for (const msg of messages) {
      if (!msg?.message) continue;

      if (extractViewOnceContent(msg.message)) {
        await viewOnceCache.remember(msg);
      }

      const reactMsg = msg.message.reactionMessage;
      if (reactMsg?.key && reactMsg.text) {
        await handleReactionTrigger({
          targetKey: reactMsg.key,
          reactorKey: msg.key,
          emoji: reactMsg.text,
        });
      }
    }
  }

  async function onReaction(reactions) {
    if (!Array.isArray(reactions)) return;
    for (const item of reactions) {
      const targetKey = item?.key;
      const reaction = item?.reaction;
      if (!targetKey || !reaction?.text) continue;

      await handleReactionTrigger({
        targetKey,
        reactorKey: reaction.key || targetKey,
        emoji: reaction.text,
      });
    }
  }

  return {
    onUpsert,
    onReaction,
    handleReactionTrigger,
  };
}
