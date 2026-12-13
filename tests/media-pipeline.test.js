import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import webpmux from 'node-webpmux';
const { Image: WebPImage } = webpmux;
import {
  applyStickerExif,
  buildStickerExifBuffer,
  imageToWebp,
  parseStickerArgs,
  probeMedia,
  runBinary,
  videoToAnimatedWebp,
  videoToOpusOgg,
  withTempDir,
} from '../src/utils/media.js';

test('parseStickerArgs parses --crop, --pair, and Pack | Author metadata', () => {
  const defaults = { pack: 'DefaultPack', author: 'DefaultAuthor', fallbackPair: false };

  assert.deepEqual(parseStickerArgs('', defaults), {
    crop: false,
    pair: false,
    pack: 'DefaultPack',
    author: 'DefaultAuthor',
  });

  assert.deepEqual(parseStickerArgs('--crop --pair My Pack | Me', defaults), {
    crop: true,
    pair: true,
    pack: 'My Pack',
    author: 'Me',
  });

  assert.deepEqual(parseStickerArgs('-c CustomOnly', defaults), {
    crop: true,
    pair: false,
    pack: 'CustomOnly',
    author: 'DefaultAuthor',
  });
});

test('buildStickerExifBuffer encodes UTF-8 JSON byte length accurately', () => {
  const buf = buildStickerExifBuffer({ pack: 'ستيكرات 🎙️', author: 'Bot ✨' });
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'II*\0');
  const declaredLen = buf.readUInt32LE(14);
  const jsonSlice = buf.subarray(22);
  assert.equal(declaredLen, jsonSlice.length);
  const parsed = JSON.parse(jsonSlice.toString('utf8'));
  assert.equal(parsed['sticker-pack-name'], 'ستيكرات 🎙️');
  assert.equal(parsed['sticker-pack-publisher'], 'Bot ✨');
});

test('ffmpeg media pipeline converts synthetic MP4 and PNG into WhatsApp WebP + Opus OGG', async () => {
  await withTempDir(async (dir) => {
    const mp4Path = path.join(dir, 'sample.mp4');
    const pngPath = path.join(dir, 'sample.png');

    await runBinary('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=3:size=640x360:rate=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      mp4Path,
    ]);

    await runBinary('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=640x360:d=1',
      '-frames:v',
      '1',
      pngPath,
    ]);

    const probe = await probeMedia(mp4Path);
    assert.equal(probe.hasAudio, true);
    assert.equal(probe.hasVideo, true);
    assert.ok(probe.duration >= 2.5);

    const anim = await videoToAnimatedWebp(mp4Path, {
      maxSec: 6,
      crop: false,
      pack: 'VoicePack',
      author: 'Tester',
    });
    assert.ok(anim.buffer.length > 0);
    assert.ok(anim.buffer.length <= 500 * 1024);

    const webp = new WebPImage();
    await webp.load(anim.buffer);
    assert.equal(webp.hasAnim, true);
    assert.ok(webp.exif && webp.exif.length > 22);

    const staticBuf = await imageToWebp(pngPath, {
      crop: true,
      pack: 'StaticPack',
      author: 'Tester',
    });
    const retagged = await applyStickerExif(staticBuf, {
      pack: 'StolenPack',
      author: 'Thief',
    });
    const retaggedImg = new WebPImage();
    await retaggedImg.load(retagged);
    assert.match(retaggedImg.exif.subarray(22).toString('utf8'), /StolenPack/);

    const oggBuf = await videoToOpusOgg(mp4Path, { maxSec: 6 });
    assert.equal(oggBuf.subarray(0, 4).toString('ascii'), 'OggS');

    const oggPath = path.join(dir, 'check.ogg');
    await fs.writeFile(oggPath, oggBuf);
    const oggProbe = await probeMedia(oggPath);
    assert.equal(oggProbe.hasAudio, true);
    assert.equal(oggProbe.hasVideo, false);
  });
});
