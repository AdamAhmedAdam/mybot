export default {
  name: 'reload',
  aliases: ['rl'],
  category: 'admin',
  description: 'Hot-reload all commands from src/commands/ without restarting.',
  usage: 'reload',
  ownerOnly: true,

  async execute({ commandRegistry, reply, react }) {
    const count = await commandRegistry.reload();
    await react('✅');
    await reply(`Reloaded *${count}* commands from \`src/commands/\`.`);
  },
};
