import { jidNormalizedUser } from 'baileys';
import { getContextInfo } from '../utils/jid.js';
import { extractViewOnceContent, revealViewOnceToOwner } from '../utils/viewOnceReveal.js';

export default {
  name: 'reveal',
  aliases: ['vv', 'rvo'],
  category: 'privacy',
  description: 'Reveal a replied View-Once message to owner DM, or toggle 👍 reaction auto-reveal.',
  usage: 'reveal [--here] | reveal <on|off|status|emoji 👍>',
  ownerOnly: true,

  async execute({ sock, msg, args, chatJid, prefix, config, configStore, viewOnceCache, reply, react, trackSent }) {
    const sub = (args[0] || '').toLowerCase();

    if (sub === 'on' || sub === 'off') {
      const updated = await configStore.setViewOnceReveal({ enabled: sub === 'on' });
      await react('✅');
      await reply(
        `View-Once reaction reveal (${updated.viewOnceRevealEmoji}) is now *${updated.viewOnceRevealEnabled ? 'ON' : 'OFF'}*.`
      );
      return;
    }

    if (sub === 'emoji') {
      if (!args[1]) {
        await reply(`Usage: *${prefix}reveal emoji 👍*`);
        return;
      }
      const updated = await configStore.setViewOnceReveal({ emoji: args[1] });
      await react('✅');
      await reply(`View-Once reveal trigger reaction set to: ${updated.viewOnceRevealEmoji}`);
      return;
    }

    if (sub === 'status') {
      await reply(
        `*View-Once Reveal Settings*\n` +
          `• Reaction auto-reveal: *${config.viewOnceRevealEnabled ? 'ON' : 'OFF'}*\n` +
          `• Trigger emoji: ${config.viewOnceRevealEmoji}\n` +
          `• Destination: Bot owner DM\n\n` +
          `React with ${config.viewOnceRevealEmoji} on any View-Once image/video/voice, or reply with *${prefix}vv*`
      );
      return;
    }

    const ctx = getContextInfo(msg.message);
    const targetKey = ctx?.stanzaId
      ? {
          remoteJid: chatJid,
          id: ctx.stanzaId,
          participant: ctx.participant || undefined,
          fromMe: false,
        }
      : null;

    let targetMsg = targetKey && viewOnceCache ? viewOnceCache.lookup(targetKey) : null;
    if (!targetMsg && ctx?.quotedMessage && extractViewOnceContent(ctx.quotedMessage)) {
      targetMsg = { key: targetKey || msg.key, message: ctx.quotedMessage };
    }

    if (!targetMsg) {
      await reply(
        `Reply to a View-Once message with *${prefix}vv* (or react with ${config.viewOnceRevealEmoji}) to reveal it to your DM.\n` +
          `Settings: *${prefix}reveal on|off|status*`
      );
      return;
    }

    const sendHere = args.some((a) => a.toLowerCase() === '--here');
    const destinationJid = sendHere
      ? chatJid
      : sock?.user?.id
        ? jidNormalizedUser(sock.user.id)
        : chatJid;

    await react('⏳');
    try {
      await revealViewOnceToOwner({
        sock,
        targetMsg,
        destinationJid,
        trackSent,
      });
      await react('✅');
    } catch (err) {
      await react('❌');
      await reply(`Could not reveal View-Once: ${err?.message || 'Unknown error.'}`);
    }
  },
};
