import os from 'node:os';
import { formatUptime } from '../utils/jid.js';

export default {
  name: 'info',
  aliases: ['botinfo', 'status'],
  category: 'general',
  description: 'Show bot status, uptime, runtime environment, and active settings.',
  usage: 'info',
  ownerOnly: false,

  async execute({ sock, config, commandRegistry, startedAt, reply }) {
    const uptime = formatUptime(Date.now() - startedAt);
    const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const isTermux = process.platform === 'android' || Boolean(process.env.TERMUX_VERSION);
    const envLabel = isTermux
      ? `Termux (Android ${os.arch()})`
      : `${os.platform()} (${os.arch()})`;

    const text = [
      '*Bot Information*',
      `• Account: ${sock.user?.name || sock.user?.id || 'Connected'}`,
      `• Prefix: *${config.prefix}*`,
      `• Mode: *${config.mode}*`,
      `• Commands loaded: ${commandRegistry.list().length}`,
      `• Uptime: ${uptime}`,
      `• Runtime: Node ${process.version} on ${envLabel}`,
      `• Memory (RSS): ${rssMb} MB`,
      `• Sticker Pack: ${config.stickerPack} | ${config.stickerAuthor}`,
      `• Voice Sticker Max: ${config.voiceStickerMaxSec}s`,
      `• View-Once Reveal: ${config.viewOnceRevealEnabled ? `ON (${config.viewOnceRevealEmoji} -> Owner DM)` : 'OFF'}`,
    ].join('\n');

    await reply(text);
  },
};
