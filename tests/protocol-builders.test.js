import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import protobuf from 'protobufjs';
import { normalizeCustomPairingCode } from '../src/auth/pairing.js';
import { createConfigStore } from '../src/config/store.js';
import { getQuotedContext, isOwner, stripDevice, unwrapMessage } from '../src/utils/jid.js';
import { buildSoundStickerMessage } from '../src/utils/soundSticker.js';
import {
  createViewOnceCache,
  createViewOnceReactionHandler,
  extractViewOnceContent,
  revealViewOnceToOwner,
} from '../src/utils/viewOnceReveal.js';
import { buildViewOnceTextMessage } from '../src/utils/viewOnceText.js';

test('normalizeCustomPairingCode validates 8-char alphanumeric codes', () => {
  assert.equal(normalizeCustomPairingCode(''), null);
  assert.equal(normalizeCustomPairingCode('ab12cd34'), 'AB12CD34');
  assert.throws(() => normalizeCustomPairingCode('SHORT'));
  assert.throws(() => normalizeCustomPairingCode('AB12-345'));
});

test('JID helpers handle Baileys v7 LIDs, device suffixes, wrappers, and quotes', () => {
  assert.equal(stripDevice('201012345678:12@s.whatsapp.net'), '201012345678@s.whatsapp.net');
  assert.equal(stripDevice('987654321:2@lid'), '987654321@lid');

  const sock = { user: { id: '201012345678:1@s.whatsapp.net', lid: '987654321:0@lid' } };
  const config = { owners: ['201099999999'] };

  assert.equal(
    isOwner(sock, { key: { remoteJid: '987654321@lid', fromMe: false } }, config),
    true
  );
  assert.equal(
    isOwner(
      sock,
      { key: { remoteJid: '120363000@g.us', participant: '201099999999:3@s.whatsapp.net' } },
      config
    ),
    true
  );
  assert.equal(
    isOwner(sock, { key: { remoteJid: '201055555555@s.whatsapp.net', fromMe: false } }, config),
    false
  );

  const wrapped = {
    ephemeralMessage: {
      message: {
        viewOnceMessageV2: {
          message: {
            extendedTextMessage: {
              text: '.tvt hi',
              contextInfo: {
                stanzaId: 'QUOTED-1',
                participant: '201055555555@s.whatsapp.net',
                quotedMessage: { conversation: 'Secret body' },
              },
            },
          },
        },
      },
    },
  };

  assert.equal(unwrapMessage(wrapped)?.extendedTextMessage?.text, '.tvt hi');
  const quoted = getQuotedContext({ key: { remoteJid: 'chat@s.whatsapp.net' }, message: wrapped });
  assert.equal(quoted?.stanzaId, 'QUOTED-1');
  assert.equal(quoted?.text, 'Secret body');
});

test('buildViewOnceTextMessage wraps extendedTextMessage inside viewOnceMessageV2', () => {
  const mockProto = {
    Message: {
      fromObject(obj) {
        return obj;
      },
    },
  };

  const payload = buildViewOnceTextMessage({
    text: 'Top secret text',
    contextInfo: { stanzaId: 'Q1' },
    waProto: mockProto,
  });

  assert.equal(payload.viewOnceMessageV2.message.extendedTextMessage.text, 'Top secret text');
  assert.equal(payload.viewOnceMessageV2.message.extendedTextMessage.contextInfo.stanzaId, 'Q1');
  assert.throws(() => buildViewOnceTextMessage({ text: '   ', waProto: mockProto }));
});

test('buildSoundStickerMessage verifies native proto support vs pair fallback via roundtrip', () => {
  const root = protobuf.Root.fromJSON({
    nested: {
      AudioMessage: {
        fields: {
          url: { type: 'string', id: 1 },
          mimetype: { type: 'string', id: 2 },
          seconds: { type: 'uint32', id: 5 },
          ptt: { type: 'bool', id: 6 },
        },
      },
      StickerMessage: {
        fields: {
          url: { type: 'string', id: 1 },
          isAnimated: { type: 'bool', id: 13 },
          audioMessage: { type: 'AudioMessage', id: 26 },
        },
      },
      Message: {
        fields: {
          stickerMessage: { type: 'StickerMessage', id: 26 },
        },
      },
    },
  });

  const MockMessage = root.lookupType('Message');
  const res = buildSoundStickerMessage({
    stickerMedia: { stickerMessage: { url: 'https://mmg.whatsapp.net/s' } },
    audioMedia: { audioMessage: { url: 'https://mmg.whatsapp.net/a', mimetype: 'audio/ogg; codecs=opus' } },
    seconds: 4,
    waProto: { Message: MockMessage },
  });

  assert.equal(res.nativeSupported, true);
  assert.equal(res.strategy, 'stickerAudioField26');
  assert.equal(res.message.stickerMessage.audioMessage.url, 'https://mmg.whatsapp.net/a');
});

test('viewOnceReveal caches view-once images and forwards to owner DM on 👍 reaction', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-vo-test-'));
  try {
    const configStore = createConfigStore({ dataDir: dir, env: {} });
    await configStore.load();

    const cache = createViewOnceCache({ dataDir: dir, waProto: null });
    await cache.load();

    const incomingViewOnce = {
      key: {
        remoteJid: '120363000111@g.us',
        id: 'VO-IMG-1',
        fromMe: false,
        participant: '201055555555@s.whatsapp.net',
      },
      message: {
        viewOnceMessageV2: {
          message: {
            imageMessage: {
              url: 'https://mmg.whatsapp.net/v/vo.enc',
              mediaKey: Buffer.from([1, 2, 3, 4]),
              caption: 'Look quick',
            },
          },
        },
      },
    };

    assert.equal(extractViewOnceContent(incomingViewOnce.message)?.mediaType, 'imageMessage');

    const sentToDm = [];
    const sock = {
      user: { id: '201012345678:1@s.whatsapp.net', lid: '999999:1@lid' },
      async sendMessage(jid, payload) {
        sentToDm.push({ jid, payload });
        return { key: { id: `dm-${sentToDm.length}` } };
      },
    };

    const handler = createViewOnceReactionHandler({
      sock,
      configStore,
      viewOnceCache: cache,
      revealFn: ({ sock: s, targetMsg, destinationJid }) =>
        revealViewOnceToOwner({
          sock: s,
          targetMsg,
          destinationJid,
          downloadFn: async () => Buffer.from('fake-jpeg-bytes'),
        }),
    });

    await handler.onUpsert({ messages: [incomingViewOnce] });
    assert.ok(cache.lookup(incomingViewOnce.key));

    // Non-owner 👍 reaction must be ignored
    await handler.onReaction([
      {
        key: incomingViewOnce.key,
        reaction: {
          key: { remoteJid: '120363000111@g.us', participant: '201055555555@s.whatsapp.net', fromMe: false },
          text: '👍',
        },
      },
    ]);
    assert.equal(sentToDm.length, 0);

    // Owner non-thumbs-up reaction must be ignored
    await handler.onReaction([
      {
        key: incomingViewOnce.key,
        reaction: {
          key: { remoteJid: '120363000111@g.us', participant: '201012345678@s.whatsapp.net', fromMe: true },
          text: '❤️',
        },
      },
    ]);
    assert.equal(sentToDm.length, 0);

    // Owner 👍 reaction reveals to owner DM (and duplicate upsert event is deduplicated)
    await handler.onReaction([
      {
        key: incomingViewOnce.key,
        reaction: {
          key: { remoteJid: '120363000111@g.us', participant: '201012345678@s.whatsapp.net', fromMe: true },
          text: '👍',
        },
      },
    ]);
    await handler.onUpsert({
      messages: [
        {
          key: { remoteJid: '120363000111@g.us', fromMe: true, id: 'REACT-1' },
          message: { reactionMessage: { key: incomingViewOnce.key, text: '👍' } },
        },
      ],
    });

    assert.equal(sentToDm.length, 1);
    assert.equal(sentToDm[0].jid, '201012345678@s.whatsapp.net');
    assert.deepEqual(sentToDm[0].payload.image, Buffer.from('fake-jpeg-bytes'));
    assert.match(sentToDm[0].payload.caption, /Look quick/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
