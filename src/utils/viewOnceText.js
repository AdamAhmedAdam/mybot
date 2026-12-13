import { generateWAMessageFromContent, proto } from 'baileys';

/**
 * Construct a native WhatsApp View-Once Text protobuf payload (viewOnceMessageV2 -> extendedTextMessage).
 */
export function buildViewOnceTextMessage({ text, contextInfo = null, waProto = proto }) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    throw new Error('View-once text cannot be empty.');
  }

  return waProto.Message.fromObject({
    viewOnceMessageV2: {
      message: {
        extendedTextMessage: {
          text: cleaned,
          ...(contextInfo ? { contextInfo } : {}),
        },
      },
    },
  });
}

/**
 * Relay a native View-Once Text message via Baileys, preserving reply context if provided.
 */
export async function sendViewOnceText({
  sock,
  chatJid,
  text,
  quotedContext = null,
  trackSent = () => {},
}) {
  const contextInfo = quotedContext?.stanzaId
    ? {
        stanzaId: quotedContext.stanzaId,
        participant: quotedContext.participant || quotedContext.key?.remoteJid,
        quotedMessage: quotedContext.rawQuotedMessage || quotedContext.message,
      }
    : null;

  const messageObj = buildViewOnceTextMessage({ text, contextInfo });
  const waMsg = generateWAMessageFromContent(chatJid, messageObj, {
    userJid: sock.user?.id,
  });

  await sock.relayMessage(chatJid, waMsg.message, { messageId: waMsg.key.id });
  trackSent(waMsg);
  return waMsg;
}
