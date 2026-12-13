import {
  extractMessageText,
  getGroupAdminStatus,
  getSenderCandidates,
  isGroupJid,
  isOwner,
  unwrapMessage,
} from '../utils/jid.js';

const MAX_TRACKED_SENT_IDS = 300;
const OWNER_BYPASS_COMMANDS = new Set([
  'mode',
  'setprefix',
  'reload',
  'owner',
  'info',
  'help',
  'reveal',
]);

/**
 * Check whether an incoming chat/user passes the active bot access mode.
 * Owners retain access to core admin commands from any chat to prevent mode lockouts.
 */
export function isAllowedByMode({ mode, isGroup, owner, cmd }) {
  if (mode === 'private') return owner;

  if (owner && (cmd.ownerOnly || OWNER_BYPASS_COMMANDS.has(cmd.name))) {
    return true;
  }

  if (mode === 'groups') return isGroup;
  if (mode === 'dms') return !isGroup;
  return true; // public
}

/**
 * Create the Baileys messages.upsert handler with prefix parsing, mode checks,
 * permission guards, and per-user media cooldowns.
 */
export function createMessageHandler({
  sock,
  configStore,
  commandRegistry,
  cacheMessage = () => {},
  viewOnceCache = null,
  startedAt = Date.now(),
}) {
  const sentBotMessageIds = new Set();
  const cooldowns = new Map();

  function trackSent(sentMsg) {
    const id = sentMsg?.key?.id;
    if (!id) return;
    sentBotMessageIds.add(id);
    if (sentBotMessageIds.size > MAX_TRACKED_SENT_IDS) {
      const oldest = sentBotMessageIds.values().next().value;
      sentBotMessageIds.delete(oldest);
    }
  }

  function checkCooldown(senderKey, cmd, defaultMediaCooldownMs, owner) {
    if (owner) return 0;
    const effectiveCooldown =
      cmd.cooldownMs !== null
        ? cmd.cooldownMs
        : cmd.category === 'media'
          ? defaultMediaCooldownMs
          : 0;

    if (effectiveCooldown <= 0) return 0;

    const bucketKey = `${cmd.name}:${senderKey}`;
    const now = Date.now();
    const expiresAt = cooldowns.get(bucketKey) || 0;
    if (now < expiresAt) {
      return Math.ceil((expiresAt - now) / 1000);
    }

    cooldowns.set(bucketKey, now + effectiveCooldown);
    if (cooldowns.size > 1000) {
      for (const [k, exp] of cooldowns.entries()) {
        if (exp <= now) cooldowns.delete(k);
      }
    }
    return 0;
  }

  async function processSingleMessage(msg) {
    const remoteJid = msg?.key?.remoteJid;
    if (!msg?.message || !remoteJid || remoteJid === 'status@broadcast') return;
    if (sentBotMessageIds.has(msg.key?.id)) return;

    cacheMessage(msg.key, msg.message);

    const unwrapped = unwrapMessage(msg.message);
    const body = extractMessageText(unwrapped).trim();
    if (!body) return;

    const config = configStore.get();
    if (!body.startsWith(config.prefix)) return;

    const withoutPrefix = body.slice(config.prefix.length).trim();
    if (!withoutPrefix) return;

    const tokens = withoutPrefix.split(/\s+/);
    const invokedName = tokens[0].toLowerCase();
    const cmd = commandRegistry.get(invokedName);
    if (!cmd) return;

    const rawArgs = withoutPrefix.slice(tokens[0].length).trim();
    const args = tokens.slice(1);
    const isGroup = isGroupJid(remoteJid);
    const senderCandidates = getSenderCandidates(msg);
    const senderJid = senderCandidates[0] || remoteJid;
    const owner = isOwner(sock, msg, config);

    if (!isAllowedByMode({ mode: config.mode, isGroup, owner, cmd })) {
      return;
    }

    const reply = async (textOrContent, options = {}) => {
      const payload =
        typeof textOrContent === 'string' ? { text: textOrContent } : textOrContent;
      const sent = await sock.sendMessage(remoteJid, payload, {
        quoted: msg,
        ...options,
      });
      trackSent(sent);
      return sent;
    };

    const react = async (emoji) => {
      try {
        const sent = await sock.sendMessage(remoteJid, {
          react: { text: emoji, key: msg.key },
        });
        trackSent(sent);
      } catch {
        // Ignore reaction errors on unsupported message stubs
      }
    };

    if (cmd.ownerOnly && !owner) {
      await reply('This command is restricted to the bot owner.');
      return;
    }

    if (cmd.groupOnly && !isGroup) {
      await reply('This command can only be used inside a group chat.');
      return;
    }

    if (cmd.dmOnly && isGroup) {
      await reply('This command can only be used in direct messages (DMs).');
      return;
    }

    let groupAdminStatus = null;
    if (cmd.adminOnly) {
      if (!isGroup) {
        await reply('This command can only be used inside a group chat.');
        return;
      }
      groupAdminStatus = await getGroupAdminStatus(sock, remoteJid, senderCandidates);
      if (!owner && !groupAdminStatus.isUserAdmin) {
        await reply('Only group admins can use this command.');
        return;
      }
    }

    const waitSeconds = checkCooldown(senderJid, cmd, config.mediaCooldownMs, owner);
    if (waitSeconds > 0) {
      await reply(`Please wait ${waitSeconds}s before using "${config.prefix}${cmd.name}" again.`);
      return;
    }

    try {
      await cmd.execute({
        sock,
        msg,
        unwrappedMessage: unwrapped,
        chatJid: remoteJid,
        senderJid,
        senderCandidates,
        isGroup,
        isOwner: owner,
        groupAdminStatus,
        commandName: invokedName,
        args,
        rawArgs,
        text: rawArgs,
        prefix: config.prefix,
        config,
        configStore,
        commandRegistry,
        viewOnceCache,
        startedAt,
        reply,
        react,
        trackSent,
      });
    } catch (err) {
      console.error(`[cmd:${cmd.name}] Execution failed:`, err);
      await reply(`Command failed: ${err?.message || 'Unexpected error.'}`);
    }
  }

  return async function onMessagesUpsert({ type, messages }) {
    if (type !== 'notify' || !Array.isArray(messages)) return;
    for (const msg of messages) {
      try {
        await processSingleMessage(msg);
      } catch (err) {
        console.error('[router] Error processing message:', err);
      }
    }
  };
}
