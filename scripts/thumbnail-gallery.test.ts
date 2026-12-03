import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {readThumbnailGallery} from './thumbnail-gallery.ts';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

test('publishes verified media separately and rejects stale art or damaged images', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'thumbnail-gallery-test-'));
  try {
    const source = path.join(root, 'site/thumbnails');
    await mkdir(path.join(source, 'card-scenes'), {recursive: true});
    await writeFile(path.join(root, 'art.svg'), 'current art');
    const files = Object.fromEntries(['card-scenes.gif', ...['01','02','03','04'].map(n => `card-scenes/${n}.webp`)]
      .map(name => [name, sha(name)]));
    for (const name of Object.keys(files)) await writeFile(path.join(source, name), name);
    await writeFile(path.join(source, 'manifest.json'), JSON.stringify({
      formatVersion: 1, captureUrl: 'https://example.org/published-work/',
      sourceFiles: {'art.svg': sha('current art')}, files,
    }));
    const gallery = await readThumbnailGallery(root);
    assert.match(gallery.href, /^media\/card-scenes-[a-f0-9]{16}\/$/u);
    const pages = path.join(root, 'dist/pages');
    await mkdir(path.join(pages, 'editions/old'), {recursive: true});
    await writeFile(path.join(pages, 'editions/old/card-scenes.gif'), 'historic');
    await gallery.publish(pages);
    assert.equal(await readFile(path.join(pages, gallery.href, 'card-scenes.gif'), 'utf8'), 'card-scenes.gif');
    assert.equal(await readFile(path.join(pages, 'editions/old/card-scenes.gif'), 'utf8'), 'historic');
    await writeFile(path.join(root, 'art.svg'), 'new art');
    await assert.rejects(readThumbnailGallery(root), /source changed; recapture/u);
    await writeFile(path.join(root, 'art.svg'), 'current art');
    await writeFile(path.join(source, 'card-scenes.gif'), 'damaged');
    await assert.rejects(readThumbnailGallery(root), /checksum mismatch/u);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
