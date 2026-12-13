const CATEGORY_ORDER = ['media', 'privacy', 'general', 'admin'];

export default {
  name: 'help',
  aliases: ['menu', 'commands'],
  category: 'general',
  description: 'List all available commands grouped by category.',
  usage: 'help [command]',
  ownerOnly: false,

  async execute({ args, prefix, config, commandRegistry, reply }) {
    if (args.length) {
      const target = commandRegistry.get(args[0].replace(/^\W+/, ''));
      if (!target) {
        await reply(`Unknown command "${args[0]}". Send *${prefix}help* for the full list.`);
        return;
      }

      const aliases = target.aliases.length
        ? target.aliases.map((a) => `${prefix}${a}`).join(', ')
        : 'None';

      await reply(
        [
          `*${prefix}${target.name}*`,
          `• Description: ${target.description}`,
          `• Usage: ${prefix}${target.usage}`,
          `• Aliases: ${aliases}`,
          `• Category: ${target.category}`,
          `• Owner only: ${target.ownerOnly ? 'Yes' : 'No'}`,
        ].join('\n')
      );
      return;
    }

    const all = commandRegistry.list();
    const groups = new Map();
    for (const cmd of all) {
      if (!groups.has(cmd.category)) groups.set(cmd.category, []);
      groups.get(cmd.category).push(cmd);
    }

    const orderedCategories = [
      ...CATEGORY_ORDER.filter((c) => groups.has(c)),
      ...[...groups.keys()].filter((c) => !CATEGORY_ORDER.includes(c)).sort(),
    ];

    const sections = [];
    for (const category of orderedCategories) {
      const cmds = groups.get(category).sort((a, b) => a.name.localeCompare(b.name));
      const lines = cmds.map((c) => {
        const aliasPart = c.aliases.length
          ? ` (${c.aliases.map((a) => `${prefix}${a}`).join(', ')})`
          : '';
        const lock = c.ownerOnly ? ' [owner]' : '';
        return `• *${prefix}${c.name}*${aliasPart}${lock} — ${c.description}`;
      });
      sections.push(`*${category.toUpperCase()}*\n${lines.join('\n')}`);
    }

    const header = `*Command Menu* (prefix: *${config.prefix}* | mode: *${config.mode}*)`;
    const footer = `Tip: Send *${prefix}help <command>* for usage details.`;
    await reply(`${header}\n\n${sections.join('\n\n')}\n\n${footer}`);
  },
};
