import { VALID_MODES } from '../config/store.js';

const MODE_DESCRIPTIONS = {
  public: 'Everyone in DMs and groups can use commands.',
  private: 'Only bot owners can use commands.',
  groups: 'Commands work in group chats (owner retains admin access everywhere).',
  dms: 'Commands work in direct messages (owner retains admin access everywhere).',
};

export default {
  name: 'mode',
  aliases: ['setmode'],
  category: 'admin',
  description: 'Switch bot access mode (public | private | groups | dms).',
  usage: 'mode <public|private|groups|dms>',
  ownerOnly: true,

  async execute({ args, prefix, config, configStore, reply, react }) {
    if (!args.length) {
      const lines = VALID_MODES.map(
        (m) => `${m === config.mode ? '• *' + m + '* (active)' : '• ' + m}: ${MODE_DESCRIPTIONS[m]}`
      );
      await reply(
        `*Bot Access Mode*\n${lines.join('\n')}\n\nSwitch with: *${prefix}mode <mode>*`
      );
      return;
    }

    const updated = await configStore.setMode(args[0]);
    await react('✅');
    await reply(`Bot mode changed to *${updated.mode}*.\n${MODE_DESCRIPTIONS[updated.mode]}`);
  },
};
