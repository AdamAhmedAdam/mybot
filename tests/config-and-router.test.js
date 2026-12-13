import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createConfigStore } from '../src/config/store.js';
import { createCommandRegistry } from '../src/handlers/commandLoader.js';
import { createMessageHandler, isAllowedByMode } from '../src/handlers/messageHandler.js';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('createConfigStore persists prefix, mode, and owners atomically', async () => {
  await withTempDir(async (dir) => {
    const store = createConfigStore({ dataDir: dir, env: {} });
    const initial = await store.load();
    assert.equal(initial.prefix, '.');
    assert.equal(initial.mode, 'public');

    await store.setPrefix('!');
    await store.setMode('private');
    await store.addOwner('+20 101-234-5678');

    const reloaded = createConfigStore({ dataDir: dir, env: {} });
    const state = await reloaded.load();
    assert.equal(state.prefix, '!');
    assert.equal(state.mode, 'private');
    assert.deepEqual(state.owners, ['201012345678']);

    await assert.rejects(() => store.setPrefix('a b'));
    await assert.rejects(() => store.setMode('invalid'));
  });
});

test('createCommandRegistry loads built-in commands, skips _template.js, and hot-reloads', async () => {
  const realRegistry = createCommandRegistry(path.resolve('./src/commands'));
  const count = await realRegistry.reload();
  assert.ok(count >= 11);
  assert.equal(realRegistry.get('tvs')?.name, 'tovoicesticker');
  assert.equal(realRegistry.get('tvt')?.name, 'toviewoncet');
  assert.equal(realRegistry.get('s')?.name, 'sticker');
  assert.equal(realRegistry.get('example'), null);

  await withTempDir(async (dir) => {
    await fs.writeFile(path.join(dir, '_ignored.js'), 'export default { name: "ignored", execute() {} };');
    await fs.writeFile(
      path.join(dir, 'hello.js'),
      'export default { name: "hello", aliases: ["hi"], execute() { return "v1"; } };'
    );

    const reg = createCommandRegistry(dir);
    assert.equal(await reg.reload(), 1);
    assert.equal(reg.get('hi')?.execute(), 'v1');
    assert.equal(reg.get('ignored'), null);

    await fs.writeFile(
      path.join(dir, 'hello.js'),
      'export default { name: "hello", aliases: ["hi"], execute() { return "v2"; } };'
    );
    await reg.reload();
    assert.equal(reg.get('hello')?.execute(), 'v2');
  });
});

test('isAllowedByMode enforces public, private, groups, dms, and owner anti-lockout', () => {
  const normalCmd = { name: 'ping', ownerOnly: false };
  const adminCmd = { name: 'mode', ownerOnly: true };

  assert.equal(isAllowedByMode({ mode: 'public', isGroup: true, owner: false, cmd: normalCmd }), true);
  assert.equal(isAllowedByMode({ mode: 'private', isGroup: false, owner: false, cmd: normalCmd }), false);
  assert.equal(isAllowedByMode({ mode: 'private', isGroup: true, owner: true, cmd: normalCmd }), true);
  assert.equal(isAllowedByMode({ mode: 'groups', isGroup: false, owner: false, cmd: normalCmd }), false);
  assert.equal(isAllowedByMode({ mode: 'groups', isGroup: false, owner: true, cmd: adminCmd }), true);
  assert.equal(isAllowedByMode({ mode: 'dms', isGroup: true, owner: false, cmd: normalCmd }), false);
  assert.equal(isAllowedByMode({ mode: 'dms', isGroup: true, owner: true, cmd: adminCmd }), true);
});

test('createMessageHandler routes commands, blocks unauthorized owner commands, and enforces cooldowns', async () => {
  await withTempDir(async (dir) => {
    const store = createConfigStore({ dataDir: dir, env: { BOT_PREFIX: '.', MEDIA_COOLDOWN_SEC: '5' } });
    await store.load();
    await store.addOwner('201111111111');

    let mediaCalls = 0;
    const mockRegistry = {
      get(name) {
        if (name === 'tvs') {
          return {
            name: 'tovoicesticker',
            aliases: ['tvs'],
            category: 'media',
            ownerOnly: false,
            groupOnly: false,
            dmOnly: false,
            adminOnly: false,
            cooldownMs: 5000,
            async execute({ reply }) {
              mediaCalls += 1;
              await reply(`ok:${mediaCalls}`);
            },
          };
        }
        if (name === 'mode') {
          return {
            name: 'mode',
            aliases: [],
            category: 'admin',
            ownerOnly: true,
            groupOnly: false,
            dmOnly: false,
            adminOnly: false,
            cooldownMs: 0,
            async execute({ reply }) {
              await reply('mode-ok');
            },
          };
        }
        return null;
      },
    };

    const sent = [];
    const sock = {
      user: { id: '201111111111:1@s.whatsapp.net', lid: '999999:1@lid' },
      async sendMessage(jid, payload) {
        const record = { jid, payload, key: { id: `sent-${sent.length + 1}` } };
        sent.push(record);
        return record;
      },
    };

    const handler = createMessageHandler({
      sock,
      configStore: store,
      commandRegistry: mockRegistry,
    });

    // Non-owner calls ownerOnly command
    await handler({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '202222222222@s.whatsapp.net', id: 'm1', fromMe: false },
          message: { conversation: '.mode private' },
        },
      ],
    });
    assert.match(sent.at(-1).payload.text, /restricted to the bot owner/i);

    // Non-owner triggers media command twice quickly -> second triggers cooldown
    await handler({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '202222222222@s.whatsapp.net', id: 'm2', fromMe: false },
          message: { conversation: '.tvs' },
        },
        {
          key: { remoteJid: '202222222222@s.whatsapp.net', id: 'm3', fromMe: false },
          message: { conversation: '.tvs' },
        },
      ],
    });
    assert.equal(mediaCalls, 1);
    assert.match(sent.at(-1).payload.text, /Please wait/i);

    // Owner via LID bypasses cooldown and accesses ownerOnly command
    await handler({
      type: 'notify',
      messages: [
        {
          key: { remoteJid: '999999@lid', id: 'm4', fromMe: false },
          message: { conversation: '.mode' },
        },
      ],
    });
    assert.equal(sent.at(-1).payload.text, 'mode-ok');
  });
});
