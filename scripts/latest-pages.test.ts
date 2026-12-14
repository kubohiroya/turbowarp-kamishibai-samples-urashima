import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {publishLatestPages} from './latest-pages.ts';

const gallery = 'media/card-scenes-0123456789abcdef/';
const runtime = {repository: 'https://github.com/kubohiroya/turbowarp-kamishibai-app', version: '4.0.88'};

function entry(file: string, bytes: string) {
  return {path: file, sha256: createHash('sha256').update(bytes).digest('hex'), size: Buffer.byteLength(bytes)};
}

async function fixture(): Promise<{pages: string; story: string}> {
  const pages = await mkdtemp(path.join(tmpdir(), 'latest-pages-'));
  const story = 'editions/app-4.0.88-0123456/stories/work';
  const directory = path.join(pages, story);
  await mkdir(path.join(directory, 'web-4.0'), {recursive: true});
  await mkdir(path.join(pages, gallery, 'card-scenes'), {recursive: true});
  await Promise.all([
    writeFile(path.join(pages, 'index.html'), '<h1>work</h1>'),
    writeFile(path.join(directory, 'index.html'), '<link href="../../site-shell.css">'),
    writeFile(path.join(directory, 'work-4.0.sb3'), 'sb3'),
    writeFile(path.join(directory, 'web-4.0/index.html'), 'web'),
    writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
      JSON.stringify({runtime, output: entry('work-4.0.sb3', 'sb3'), web: entry('web-4.0/index.html', 'web')})),
  ]);
  return {pages, story};
}

test('latest/ keeps the current story files and records under a fixed URL', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const latest = await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', gallery);
  assert.equal(await readFile(path.join(latest, 'work-4.0.sb3'), 'utf8'), 'sb3');
  assert.equal(await readFile(path.join(latest, 'web-4.0/index.html'), 'utf8'), 'web');
  const redirect = await readFile(path.join(latest, 'index.html'), 'utf8');
  assert.match(redirect, /url=\.\.\//u);
  assert.match(redirect, /location\.hash/u);
});

test('latest/gallery follows the selected media across publications', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const files = ['manifest.json', 'card-scenes.gif', ...['01', '02', '03', '04'].map(n => `card-scenes/${n}.webp`)];
  for (const source of [gallery, 'media/card-scenes-fedcba9876543210/']) {
    await mkdir(path.join(pages, source, 'card-scenes'), {recursive: true});
    for (const file of files) await writeFile(path.join(pages, source, file), source + file);
    await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', source);
    for (const file of files) {
      assert.equal(await readFile(path.join(pages, 'latest/gallery', file), 'utf8'), source + file);
    }
  }
  assert.equal(await readFile(path.join(pages, gallery, 'card-scenes.gif'), 'utf8'), gallery + 'card-scenes.gif');
});

test('latest/ refuses a project its records do not vouch for', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  await writeFile(path.join(pages, story, 'work-4.0.sb3'), 'changed');
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', gallery), /size differs/u);
  await assert.rejects(publishLatestPages(pages, story, ['other-4.0.sb3'], 'work', gallery), /does not list/u);
});

test('latest/ reads a separate DSL 4 Web lock linked to the SB3', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const directory = path.join(pages, story);
  await writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
    JSON.stringify({runtime, outputs: {player: entry('work-4.0.sb3', 'sb3')}}));
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'other'), output: entry('web-4.0/index.html', 'web')}));
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', gallery), /not built from/u);
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'sb3'), output: entry('web-4.0/index.html', 'web')}));
  await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work', gallery);
});
