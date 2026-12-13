import { applyStickerExif, parseStickerArgs } from '../utils/media.js';
import { downloadMediaBuffer, resolveMediaSource } from '../utils/waMedia.js';

export default {
  name: 'steal',
  aliases: ['take', 'rename'],
  category: 'media',
  description: 'Re-tag a replied sticker with your own Pack | Author metadata.',
  usage: 'steal [Pack | Author]',
  ownerOnly: false,
  cooldownMs: 3000,

  async execute({ sock, msg, unwrappedMessage, chatJid, text, prefix, config, reply, react, trackSent }) {
    const source = resolveMediaSource({
      msg,
      unwrappedMessage,
      allowedTypes: ['stickerMessage'],
    });

    if (!source) {
      await reply(`Reply to a sticker with *${prefix}steal Pack | Author*.`);
      return;
    }

    const { pack, author } = parseStickerArgs(text, {
      pack: config.stickerPack,
      author: config.stickerAuthor,
    });

    await react('⏳');

    try {
      const stickerBuffer = await downloadMediaBuffer(sock, source.targetMessage);
      const tagged = await applyStickerExif(stickerBuffer, {
        pack,
        author,
        emojis: ['✨', '🏷️'],
      });

      const sent = await sock.sendMessage(
        chatJid,
        { sticker: tagged },
        { quoted: msg }
      );
      trackSent(sent);
      await react('✅');
    } catch (err) {
      await react('❌');
      await reply(`Could not update sticker metadata: ${err?.message || 'Unknown error.'}`);
    }
  },
};
