import { normalizeDigits } from '../config/store.js';

export default {
  name: 'owner',
  aliases: ['addowner', 'delowner'],
  category: 'admin',
  description: 'List, add, or remove extra bot owner phone numbers.',
  usage: 'owner [add <number> | del <number>]',
  ownerOnly: true,

  async execute({ commandName, args, prefix, config, configStore, reply, react }) {
    let action = 'list';
    let targetRaw = args[0];

    if (commandName === 'addowner') {
      action = 'add';
    } else if (commandName === 'delowner') {
      action = 'del';
    } else if (args[0] === 'add' || args[0] === 'del' || args[0] === 'list') {
      action = args[0];
      targetRaw = args[1];
    }

    if (action === 'add') {
      if (!targetRaw) {
        await reply(`Usage: *${prefix}addowner 201012345678*`);
        return;
      }
      const res = await configStore.addOwner(targetRaw);
      await react('✅');
      await reply(
        res.added
          ? `Added extra owner: *${res.digits}*`
          : `*${res.digits}* is already in the owner list.`
      );
      return;
    }

    if (action === 'del') {
      if (!targetRaw) {
        await reply(`Usage: *${prefix}delowner 201012345678*`);
        return;
      }
      const digits = normalizeDigits(targetRaw);
      const res = await configStore.removeOwner(digits || targetRaw);
      await react('✅');
      await reply(
        res.removed
          ? `Removed extra owner: *${res.digits}*`
          : `*${res.digits}* was not in the extra owner list.`
      );
      return;
    }

    const extra = config.owners.length ? config.owners.map((o) => `• ${o}`).join('\n') : 'None';
    await reply(
      `*Bot Owners*\n• Paired account number (always authorized)\n\n*Extra Owners:*\n${extra}\n\n` +
        `Manage with *${prefix}addowner <number>* or *${prefix}delowner <number>*.`
    );
  },
};
