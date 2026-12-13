import { getGroupAdminStatus, getQuotedContext } from '../utils/jid.js';
import { sendViewOnceText } from '../utils/viewOnceText.js';

export default {
  name: 'toviewoncet',
  aliases: ['tvt'],
  category: 'privacy',
  description: 'Send a native WhatsApp View-Once text message and auto-delete the trigger when possible.',
  usage: 'toviewoncet <text> (or reply to a text message)',
  ownerOnly: false,

  async execute({
    sock,
    msg,
    chatJid,
    senderCandidates,
    isGroup,
    text,
    prefix,
    reply,
    react,
    trackSent,
  }) {
    const quoted = getQuotedContext(msg);
    const inlineText = text.trim();
    const secretText = inlineText || (quoted?.text || '').trim();

    if (!secretText) {
      await reply(
        `Provide text or reply to a text message with *${prefix}tvt*.\n` +
          `Example: *${prefix}tvt This disappears after reading once*`
      );
      return;
    }

    // Only keep quote preview when the user typed a new reply, not when converting a quoted message itself
    const preserveQuote = Boolean(inlineText && quoted?.stanzaId);

    await sendViewOnceText({
      sock,
      chatJid,
      text: secretText,
      quotedContext: preserveQuote ? quoted : null,
      trackSent,
    });

    let deletedTrigger = false;
    try {
      let canDelete = Boolean(msg.key?.fromMe);
      if (!canDelete && isGroup) {
        const { isBotAdmin } = await getGroupAdminStatus(sock, chatJid, senderCandidates);
        canDelete = isBotAdmin;
      }

      if (canDelete) {
        await sock.sendMessage(chatJid, { delete: msg.key });
        deletedTrigger = true;
      }
    } catch {
      // Ignore deletion errors (e.g. non-admin in group or unsupported client state)
    }

    if (!deletedTrigger) {
      await react('👁️');
    }
  },
};
