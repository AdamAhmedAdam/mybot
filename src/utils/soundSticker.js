import { generateWAMessageFromContent, prepareWAMessageMedia, proto } from 'baileys';
import protobuf from 'protobufjs';

let protoPatchedAttempted = false;

/**
 * Attempt once to register StickerMessage.audioMessage (tag 26) if using protobufjs runtime.
 */
function ensureStickerAudioProtoField() {
  if (protoPatchedAttempted) return;
  protoPatchedAttempted = true;

  try {
    const stickerType = proto?.Message?.StickerMessage?.$type;
    if (stickerType && !stickerType.fields?.audioMessage && typeof stickerType.add === 'function') {
      stickerType.add(new protobuf.Field('audioMessage', 26, 'AudioMessage'));
    }
  } catch {
    // Sealed or compiled schema; detected cleanly by the encode/decode check below
  }
}

async function sendStickerAndVoicePair({
  sock,
  chatJid,
  quotedMsg,
  webpBuffer,
  oggBuffer,
  trackSent,
}) {
  const sentSticker = await sock.sendMessage(
    chatJid,
    { sticker: webpBuffer },
    { quoted: quotedMsg }
  );
  trackSent(sentSticker);

  const sentAudio = await sock.sendMessage(
    chatJid,
    {
      audio: oggBuffer,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
    },
    { quoted: sentSticker || quotedMsg }
  );
  trackSent(sentAudio);

  return { sentSticker, sentAudio };
}

/**
 * Build a WhatsApp Message object for a Sound Sticker using uploaded sticker + audio media.
 * Verifies via encode/decode roundtrip whether WAProto preserves tag 134 or tag 26.
 */
export function buildSoundStickerMessage({
  stickerMedia,
  audioMedia,
  seconds = 1,
  waProto = proto,
}) {
  ensureStickerAudioProtoField();

  const stickerPayload = {
    ...(stickerMedia?.stickerMessage || stickerMedia),
    isAnimated: true,
  };

  const audioPayload = {
    ...(audioMedia?.audioMessage || audioMedia),
    mimetype: audioMedia?.audioMessage?.mimetype || 'audio/ogg; codecs=opus',
    seconds: Math.max(1, Math.round(seconds || 1)),
    ptt: false,
  };

  // Strategy 1: Top-level FutureProofMessage wrapper `audioStickerMessage` (tag 134) if defined
  if (waProto?.Message?.$type?.fields?.audioStickerMessage) {
    const candidate = waProto.Message.fromObject({
      audioStickerMessage: {
        message: {
          stickerMessage: {
            ...stickerPayload,
            audioMessage: audioPayload,
          },
        },
      },
    });
    const encoded = waProto.Message.encode(candidate).finish();
    const decoded = waProto.Message.decode(encoded);
    if (decoded?.audioStickerMessage?.message?.stickerMessage) {
      return {
        strategy: 'audioStickerMessage',
        nativeSupported: true,
        message: candidate,
      };
    }
  }

  // Strategy 2: Embedded `StickerMessage.audioMessage` (tag 26)
  const candidate = waProto.Message.fromObject({
    stickerMessage: {
      ...stickerPayload,
      audioMessage: audioPayload,
    },
  });

  try {
    const encoded = waProto.Message.encode(candidate).finish();
    const decoded = waProto.Message.decode(encoded);
    if (
      decoded?.stickerMessage?.audioMessage?.url ||
      decoded?.stickerMessage?.audioMessage?.directPath
    ) {
      return {
        strategy: 'stickerAudioField26',
        nativeSupported: true,
        message: candidate,
      };
    }
  } catch {
    // Fall through to unsupported flag
  }

  return {
    strategy: 'pairFallbackNeeded',
    nativeSupported: false,
    message: waProto.Message.fromObject({ stickerMessage: stickerPayload }),
  };
}

/**
 * Upload animated WebP + Ogg/Opus audio and send either as a native WhatsApp Sound Sticker
 * or as an animated sticker + quoted voice note (--pair fallback).
 */
export async function sendVoiceSticker({
  sock,
  chatJid,
  quotedMsg,
  webpBuffer,
  oggBuffer,
  durationSeconds = 1,
  usePairMode = false,
  trackSent = () => {},
}) {
  if (usePairMode) {
    const pair = await sendStickerAndVoicePair({
      sock,
      chatJid,
      quotedMsg,
      webpBuffer,
      oggBuffer,
      trackSent,
    });
    return { mode: 'pair', ...pair };
  }

  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia({ sticker: webpBuffer }, { upload: sock.waUploadToServer }),
    prepareWAMessageMedia(
      { audio: oggBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: false },
      { upload: sock.waUploadToServer }
    ),
  ]);

  const built = buildSoundStickerMessage({
    stickerMedia,
    audioMedia,
    seconds: durationSeconds,
  });

  if (!built.nativeSupported) {
    const pair = await sendStickerAndVoicePair({
      sock,
      chatJid,
      quotedMsg,
      webpBuffer,
      oggBuffer,
      trackSent,
    });
    return { mode: 'auto-pair-fallback', ...pair };
  }

  const waMsg = generateWAMessageFromContent(chatJid, built.message, {
    userJid: sock.user?.id,
    quoted: quotedMsg,
  });

  await sock.relayMessage(chatJid, waMsg.message, { messageId: waMsg.key.id });
  trackSent(waMsg);

  return { mode: built.strategy, sentSticker: waMsg };
}
