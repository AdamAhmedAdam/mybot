import fs from 'node:fs/promises';
import path from 'node:path';
import {
  parseStickerArgs,
  probeMedia,
  videoToAnimatedWebp,
  videoToOpusOgg,
  withTempDir,
} from '../utils/media.js';
import { sendVoiceSticker } from '../utils/soundSticker.js';
import { downloadMediaBuffer, resolveMediaSource } from '../utils/waMedia.js';

export default {
  name: 'tovoicesticker',
  aliases: ['tvs'],
  category: 'media',
  description: 'Convert a replied (or captioned) video into a WhatsApp voice sticker.',
  usage: 'tovoicesticker [--crop] [--pair] [Pack | Author]',
  ownerOnly: false,
  cooldownMs: 3000,

  async execute({ sock, msg, unwrappedMessage, chatJid, text, prefix, config, reply, react, trackSent }) {
    const source = resolveMediaSource({
      msg,
      unwrappedMessage,
      allowedTypes: ['videoMessage'],
    });

    if (!source) {
      await reply(
        `Reply to a video (or send a video with caption) using *${prefix}tvs*.\n` +
          `Options: *--crop* (square crop), *--pair* (sticker + voice note), or *Pack | Author*.`
      );
      return;
    }

    const { crop, pair, pack, author } = parseStickerArgs(text, {
      pack: config.stickerPack,
      author: config.stickerAuthor,
      fallbackPair: config.soundStickerFallbackPair,
    });

    await react('⏳');

    try {
      const videoBuffer = await downloadMediaBuffer(sock, source.targetMessage);

      const { webpBuffer, oggBuffer, clipDuration } = await withTempDir(async (dir) => {
        const inputPath = path.join(dir, 'input.mp4');
        await fs.writeFile(inputPath, videoBuffer);

        const info = await probeMedia(inputPath);
        if (!info.hasAudio) {
          throw new Error(
            `This video has no audio track. Use *${prefix}sticker* for silent videos.`
          );
        }

        const maxSec = config.voiceStickerMaxSec || 6;
        const [webpResult, ogg] = await Promise.all([
          videoToAnimatedWebp(inputPath, { maxSec, crop, pack, author }),
          videoToOpusOgg(inputPath, { maxSec }),
        ]);

        const effectiveDuration = Math.min(
          info.duration || webpResult.duration,
          webpResult.duration
        );

        return {
          webpBuffer: webpResult.buffer,
          oggBuffer: ogg,
          clipDuration: effectiveDuration,
        };
      });

      await sendVoiceSticker({
        sock,
        chatJid,
        quotedMsg: msg,
        webpBuffer,
        oggBuffer,
        durationSeconds: clipDuration,
        usePairMode: pair,
        trackSent,
      });

      await react('✅');
    } catch (err) {
      await react('❌');
      await reply(`Could not create voice sticker: ${err?.message || 'Unknown error.'}`);
    }
  },
};
