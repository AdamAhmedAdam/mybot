import * as store from '../config/store.js';

export default {
  name: 'stickerauth',
  aliases: ['setsticker', 'packauth', 'sauth'],
  category: 'admin',
  description: 'View or set default sticker pack name and author.',
  usage: 'stickerauth <Pack Name> | <Author Name> (or reset)',
  ownerOnly: true,
  groupOnly: false,
  dmOnly: false,
  adminOnly: false,
  cooldownMs: null,
  async execute({ args, reply, react, configStore }) {
    const raw = args.join(' ').trim();
    const activeStore = configStore || store;
    const cfg = activeStore.get
      ? activeStore.get()
      : activeStore.getConfig
        ? activeStore.getConfig()
        : {};
    const update = activeStore.update || activeStore.updateConfig || activeStore.setConfig;

    if (!raw) {
      await reply(
        `*Sticker Metadata*\n• *Pack:* ${cfg.stickerPack}\n• *Author:* ${cfg.stickerAuthor}\n\nUsage: \`.stickerauth Pack Name | Author Name\``
      );
      return;
    }

    if (raw.toLowerCase() === 'reset') {
      const patch = {
        stickerPack: process.env.STICKER_PACK || 'Voice Stickers',
        stickerAuthor: process.env.STICKER_AUTHOR || 'WhatsApp Bot',
      };
      const next = update ? await update.call(activeStore, patch) : Object.assign(cfg, patch);
      await react('✅');
      await reply(
        `*Reset Sticker Metadata*\n• *Pack:* ${next.stickerPack}\n• *Author:* ${next.stickerAuthor}`
      );
      return;
    }

    const parts = raw.split('|').map((s) => s.trim());
    const patch = {
      stickerPack: parts[0] || cfg.stickerPack,
      stickerAuthor: parts.length > 1 ? parts[1] : cfg.stickerAuthor,
    };
    const next = update ? await update.call(activeStore, patch) : Object.assign(cfg, patch);
    await react('✅');
    await reply(
      `*Updated Sticker Metadata*\n• *Pack:* ${next.stickerPack}\n• *Author:* ${next.stickerAuthor}`
    );
  },
};