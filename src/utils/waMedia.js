import { downloadMediaMessage } from 'baileys';
import pino from 'pino';
import { getQuotedContext } from './jid.js';

const silentLogger = pino({ level: 'silent' });

/**
 * Locate the first matching media message from either the current message (caption)
 * or the replied-to message.
 * @param {{ msg: object, unwrappedMessage: object, allowedTypes: string[] }} params
 */
export function resolveMediaSource({ msg, unwrappedMessage, allowedTypes }) {
  for (const type of allowedTypes) {
    if (unwrappedMessage?.[type]) {
      return {
        mediaType: type,
        mediaContent: unwrappedMessage[type],
        targetMessage: { key: msg.key, message: unwrappedMessage },
      };
    }
  }

  const quoted = getQuotedContext(msg);
  if (quoted?.message) {
    for (const type of allowedTypes) {
      if (quoted.message[type]) {
        return {
          mediaType: type,
          mediaContent: quoted.message[type],
          targetMessage: quoted,
        };
      }
    }
  }

  return null;
}

/**
 * Download media bytes from a resolved WAMessage via Baileys v7 downloadMediaMessage.
 */
export async function downloadMediaBuffer(sock, targetMessage) {
  return downloadMediaMessage(
    targetMessage,
    'buffer',
    {},
    {
      logger: silentLogger,
      reuploadRequest: sock.updateMediaMessage,
    }
  );
}
