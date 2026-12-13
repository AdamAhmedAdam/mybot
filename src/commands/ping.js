import { formatUptime } from '../utils/jid.js';

export default {
  name: 'ping',
  aliases: ['p'],
  category: 'general',
  description: 'Check bot responsiveness and uptime.',
  usage: 'ping',
  ownerOnly: false,

  async execute({ msg, startedAt, reply }) {
    const msgTsMs = Number(msg.messageTimestamp || 0) * 1000;
    const latency = msgTsMs > 0 ? Math.max(0, Date.now() - msgTsMs) : null;
    const uptime = formatUptime(Date.now() - startedAt);
    const latencyLine = latency !== null ? `Latency: ~${latency}ms` : 'Pong!';
    await reply(`Pong! ${latencyLine} | Uptime: ${uptime}`);
  },
};
