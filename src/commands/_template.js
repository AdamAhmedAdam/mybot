/**
 * Command Template — Copy this file in `src/commands/` (without the leading `_`)
 * and run `.reload` in WhatsApp (or restart the bot) to register your new command.
 */
export default {
  name: 'example',
  aliases: ['ex'],
  category: 'general',
  description: 'Describe what this command does.',
  usage: 'example [args]',
  ownerOnly: false,
  groupOnly: false,
  dmOnly: false,
  adminOnly: false,
  cooldownMs: null, // Optional: number in ms (default 3000ms for media commands)

  /**
   * @param {object} ctx
   * @param {import('baileys').WASocket} ctx.sock
   * @param {import('baileys').WAMessage} ctx.msg
   * @param {string} ctx.chatJid
   * @param {string} ctx.senderJid
   * @param {boolean} ctx.isGroup
   * @param {boolean} ctx.isOwner
   * @param {string[]} ctx.args
   * @param {string} ctx.text
   * @param {string} ctx.prefix
   * @param {Function} ctx.reply
   * @param {Function} ctx.react
   */
  async execute({ args, prefix, reply, react }) {
    await react('✨');
    await reply(`Hello! You passed: ${args.join(' ') || '(nothing)'} (prefix: ${prefix})`);
  },
};
