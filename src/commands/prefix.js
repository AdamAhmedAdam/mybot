export default {
  name: 'setprefix',
  aliases: ['prefix'],
  category: 'admin',
  description: 'View or change the bot command prefix.',
  usage: 'setprefix <new_prefix>',
  ownerOnly: true,

  async execute({ args, config, configStore, reply, react }) {
    if (!args.length) {
      await reply(
        `Current command prefix: *${config.prefix}*\n` +
          `Change it with: *${config.prefix}setprefix !*`
      );
      return;
    }

    const updated = await configStore.setPrefix(args[0]);
    await react('✅');
    await reply(`Command prefix updated to: *${updated.prefix}*\nTry *${updated.prefix}help*`);
  },
};
