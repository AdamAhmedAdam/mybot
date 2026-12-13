import { normalizeDigits } from '../config/store.js';

const GROUP_META_TTL_MS = 30_000;
const groupMetaCache = new Map();

/**
 * Strip device suffix from a PN or LID JID (e.g. "123:2@s.whatsapp.net" -> "123@s.whatsapp.net").
 * @param {string | null | undefined} jid
 * @returns {string}
 */
export function stripDevice(jid) {
  if (!jid || typeof jid !== 'string') return '';
  const atIndex = jid.indexOf('@');
  if (atIndex === -1) return jid;
  const userPart = jid.slice(0, atIndex).split(':')[0];
  return `${userPart}${jid.slice(atIndex)}`;
}

/**
 * Check whether a JID is a WhatsApp group.
 * @param {string | null | undefined} jid
 * @returns {boolean}
 */
export function isGroupJid(jid) {
  return Boolean(jid && jid.endsWith('@g.us'));
}

/**
 * Collect all candidate sender JIDs for a message (supports Baileys v7 PN + LID fields).
 * @param {import('baileys').WAMessage} msg
 * @returns {string[]}
 */
export function getSenderCandidates(msg) {
  const key = msg?.key || {};
  const candidates = [];
  if (key.participant) candidates.push(key.participant);
  if (key.participantAlt) candidates.push(key.participantAlt);
  if (!isGroupJid(key.remoteJid)) {
    if (key.remoteJid) candidates.push(key.remoteJid);
    if (key.remoteJidAlt) candidates.push(key.remoteJidAlt);
  }
  return [...new Set(candidates.map(stripDevice).filter(Boolean))];
}

/**
 * Determine whether the message sender is an authorized bot owner.
 * Checks fromMe, paired user PN/LID, and configured owner numbers.
 */
export function isOwner(sock, msg, config) {
  if (msg?.key?.fromMe) return true;

  const botIds = new Set(
    [sock?.user?.id, sock?.user?.lid].map(stripDevice).filter(Boolean)
  );
  const ownerDigits = new Set(config?.owners || []);

  for (const candidate of getSenderCandidates(msg)) {
    if (botIds.has(candidate)) return true;
    const digits = normalizeDigits(candidate);
    if (digits && ownerDigits.has(digits)) return true;
  }

  return false;
}

/**
 * Resolve whether the sender and the bot are group admins (with short TTL cache).
 */
export async function getGroupAdminStatus(sock, groupJid, senderCandidates) {
  if (!isGroupJid(groupJid) || typeof sock?.groupMetadata !== 'function') {
    return { isUserAdmin: false, isBotAdmin: false };
  }

  const now = Date.now();
  let cached = groupMetaCache.get(groupJid);
  if (!cached || now - cached.fetchedAt > GROUP_META_TTL_MS) {
    const metadata = await sock.groupMetadata(groupJid);
    cached = { fetchedAt: now, metadata };
    groupMetaCache.set(groupJid, cached);
  }

  const participants = cached.metadata?.participants || [];
  const senderSet = new Set(senderCandidates.map(stripDevice));
  const botSet = new Set(
    [sock?.user?.id, sock?.user?.lid].map(stripDevice).filter(Boolean)
  );

  let isUserAdmin = false;
  let isBotAdmin = false;

  for (const p of participants) {
    const isAdmin = p.admin === 'admin' || p.admin === 'superadmin';
    if (!isAdmin) continue;

    const pIds = [p.id, p.jid, p.lid].map(stripDevice).filter(Boolean);
    if (pIds.some((id) => senderSet.has(id))) isUserAdmin = true;
    if (pIds.some((id) => botSet.has(id))) isBotAdmin = true;
  }

  return { isUserAdmin, isBotAdmin };
}

/**
 * Recursively unwrap ephemeral, view-once, edited, or document-caption wrappers.
 * @param {object | null | undefined} rawMessage
 * @returns {object | null}
 */
export function unwrapMessage(rawMessage) {
  let current = rawMessage;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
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
 * Extract the primary contextInfo object from an unwrapped message, if present.
 */
export function getContextInfo(rawMessage) {
  const msg = unwrapMessage(rawMessage);
  if (!msg) return null;
  for (const value of Object.values(msg)) {
    if (value && typeof value === 'object' && value.contextInfo) {
      return value.contextInfo;
    }
  }
  return null;
}

/**
 * Extract readable text or media caption from a WhatsApp message object.
 */
export function extractMessageText(rawMessage) {
  const msg = unwrapMessage(rawMessage);
  if (!msg) return '';

  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    msg.buttonsResponseMessage?.selectedDisplayText ||
    msg.listResponseMessage?.title ||
    ''
  );
}

/**
 * Build a synthetic WAMessage representing the quoted/replied message (for downloadMediaMessage / quoting).
 */
export function getQuotedContext(msg) {
  const ctx = getContextInfo(msg?.message);
  if (!ctx?.quotedMessage) return null;

  const quotedMsg = unwrapMessage(ctx.quotedMessage);
  const remoteJid = msg.key?.remoteJid;

  return {
    key: {
      remoteJid,
      id: ctx.stanzaId || '',
      participant: ctx.participant || undefined,
      fromMe: false,
    },
    message: quotedMsg,
    rawQuotedMessage: ctx.quotedMessage,
    stanzaId: ctx.stanzaId || '',
    participant: ctx.participant || undefined,
    text: extractMessageText(quotedMsg),
  };
}

/**
 * Format duration milliseconds into a compact human-readable uptime string.
 */
export function formatUptime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours || days) parts.push(`${hours}h`);
  if (mins || hours || days) parts.push(`${mins}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}
