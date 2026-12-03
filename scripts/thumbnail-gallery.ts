import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile} from 'node:fs/promises';
import path from 'node:path';

interface ThumbnailManifest {
  formatVersion: number;
  captureUrl: string;
  sourceFiles: Record<string, string>;
  files: Record<string, string>;
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function localFile(root: string, relative: string): string {
  assert(relative && !path.isAbsolute(relative) && !relative.split(/[\\/]/u).includes('..'),
    `Unsafe thumbnail input: ${relative}`);
  return path.join(root, relative);
}

/** Verify capture inputs and publish media without changing versioned work artifacts. */
export async function readThumbnailGallery(root: string) {
  const source = path.join(root, 'site/thumbnails');
  const bytes = await readFile(path.join(source, 'manifest.json'));
  const manifest = JSON.parse(bytes.toString()) as ThumbnailManifest;
  assert.equal(manifest.formatVersion, 1);
  assert.equal(new URL(manifest.captureUrl).protocol, 'https:');
  assert(Object.keys(manifest.sourceFiles).length > 0, 'Missing thumbnail source provenance.');
  assert.deepEqual(Object.keys(manifest.files).sort(), [
    'card-scenes.gif', 'card-scenes/01.webp', 'card-scenes/02.webp',
    'card-scenes/03.webp', 'card-scenes/04.webp',
  ]);
  for (const [relative, expected] of Object.entries(manifest.sourceFiles)) {
    assert.equal(digest(await readFile(localFile(root, relative))), expected,
      `Thumbnail source changed; recapture the gallery: ${relative}`);
  }
  for (const [relative, expected] of Object.entries(manifest.files)) {
    assert.equal(digest(await readFile(localFile(source, relative))), expected,
      `Thumbnail checksum mismatch: ${relative}`);
  }
  const href = `media/card-scenes-${digest(bytes).slice(0, 16)}/`;
  return {
    href,
    async publish(pages: string) {
      const destination = path.join(pages, href);
      await mkdir(path.join(destination, 'card-scenes'), {recursive: true});
      for (const relative of [...Object.keys(manifest.files), 'manifest.json']) {
        await copyFile(localFile(source, relative), localFile(destination, relative));
      }
    },
  };
}
