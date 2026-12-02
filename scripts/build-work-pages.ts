import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {retainPreviousPages} from './retain-pages.ts';
import {projectRoot} from './app-dependency.ts';

import {cp} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyUrashimaPublication} from './urashima-packages.ts';

const site = path.join(projectRoot, 'site');
const publish = JSON.parse(await readFile(path.join(site, 'publication.json'), 'utf8')) as {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
  samplesSourceCommit: string;
};
assert.match(publish.samplesSourceCommit, /^[a-f0-9]{40}$/u);
assert.equal(publish.edition, `editions/samples-${publish.samplesSourceCommit.slice(0, 7)}`);
assert(new URL(publish.publicUrl).pathname.endsWith(`/${publish.edition}/stories/${publish.story}/`));

const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const details = (await readFile(path.join(site, 'details.html'), 'utf8'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl));
await rm(pages, {recursive: true, force: true});
await copyUrashimaPublication(story);
for (const version of ['3', '4']) {
  await promisify(execFile)(process.execPath, ['scripts/build-urashima-workspace.ts', version], {cwd: projectRoot});
  await cp(path.join(projectRoot, '.tmp/work-packages', `urashima-${version}`), story, {recursive: true});
}
await copyFile(path.join(site, 'manifest.json'), path.join(story, 'manifest.json'));

await Promise.all([
  copyFile(path.join(site, 'story.html'), path.join(story, 'index.html')),
  copyFile(path.join(site, 'site-shell.css'), path.join(edition, 'site-shell.css')),
  copyFile(path.join(site, 'favicon.png'), path.join(edition, 'favicon.png')),
  copyFile(path.join(site, 'publication.json'), path.join(edition, 'publication.json')),
  copyFile(path.join(projectRoot, 'LICENSE'), path.join(edition, 'LICENSE')),
  writeFile(path.join(pages, '.nojekyll'), ''),
  writeFile(path.join(pages, 'index.html'), details),
]);

const storyHtml = await readFile(path.join(story, 'index.html'), 'utf8');
for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}

await retainPreviousPages(projectRoot, pages);
