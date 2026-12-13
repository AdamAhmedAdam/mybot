import fs from 'node:fs/promises';
import path from 'node:path';
import {
  imageToWebp,
  parseStickerArgs,
  videoToAnimatedWebp,
  withTempDir,
} from '../utils/media.js';
import { downloadMediaBuffer, resolveMediaSource } from '../utils/waMedia.js';

export default {
  name: 'sticker',
  aliases: ['s'],
  category: 'media',
  description: 'Convert a replied/captioned image, GIF, or video into a WhatsApp sticker.',
  usage: 'sticker [--crop] [Pack | Author]',
  ownerOnly: false,
  cooldownMs: 3000,

  async execute({ sock, msg, unwrappedMessage, chatJid, text, prefix, config, reply, react, trackSent }) {
    const source = resolveMediaSource({
      msg,
      unwrappedMessage,
      allowedTypes: ['imageMessage', 'videoMessage'],
    });

    if (!source) {
      await reply(
        `Reply to an image, GIF, or video (or add caption) with *${prefix}sticker*.\n` +
          `Options: *--crop* (square crop), *Pack | Author*.`
      );
      return;
    }

    const { crop, pack, author } = parseStickerArgs(text, {
      pack: config.stickerPack,
      author: config.stickerAuthor,
    });

    await react('⏳');

    try {
      const mediaBuffer = await downloadMediaBuffer(sock, source.targetMessage);

      const webpBuffer = await withTempDir(async (dir) => {
        const isVideo = source.mediaType === 'videoMessage';
        const inputPath = path.join(dir, isVideo ? 'input.mp4' : 'input.img');
        await fs.writeFile(inputPath, mediaBuffer);

        if (isVideo) {
          const result = await videoToAnimatedWebp(inputPath, {
            maxSec: config.voiceStickerMaxSec || 6,
            crop,
            pack,
            author,
            emojis: ['✨', '🎬'],
          });
          return result.buffer;
        }

        return imageToWebp(inputPath, {
          crop,
          pack,
          author,
          emojis: ['✨', '🖼️'],
        });
      });

      const sent = await sock.sendMessage(
        chatJid,
        { sticker: webpBuffer },
        { quoted: msg }
      );
      trackSent(sent);
      await react('✅');
    } catch (err) {
      await react('❌');
      await reply(`Could not create sticker: ${err?.message || 'Unknown error.'}`);
    }
  },
};
