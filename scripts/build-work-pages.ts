import {assertPosePublication} from './pose-models.ts';
import {publishLoaderProjects} from './publish-loader-projects.ts';
import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {renderSiteHeader} from '@kubohiroya/turbowarp-kamishibai-site-navigation';
import {publishEditionPages, renderEditionHistory} from '@kubohiroya/turbowarp-kamishibai-work-tools/edition-pages';
import {publishLatestPages} from '@kubohiroya/turbowarp-kamishibai-work-tools/latest-pages';
import {readPreviousEditions} from '@kubohiroya/turbowarp-kamishibai-work-tools/previous-pages';
import {retainPreviousPages} from '@kubohiroya/turbowarp-kamishibai-work-tools/retain-pages';
import {readThumbnailGallery} from '@kubohiroya/turbowarp-kamishibai-work-tools/thumbnail-gallery';
import {projectRoot, readAppRelease, work} from './app-dependency.ts';

import {cp} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyUrashimaPublication} from './urashima-packages.ts';

type ArtifactRecord = {size: number; sha256: string};

function artifactSize(bytes: number): string {
  const exact = bytes.toLocaleString('ja-JP');
  if (bytes < 1000) return `${exact} bytes`;
  const [divisor, unit] = bytes >= 1_000_000 ? [1_000_000, 'MB'] as const : [1000, 'KB'] as const;
  const formatted = (bytes / divisor).toLocaleString('ja-JP', {maximumFractionDigits: 1});
  return `${formatted} ${unit}（${exact} bytes）`;
}

const site = path.join(projectRoot, 'site');
const publish = JSON.parse(await readFile(path.join(site, 'publication.json'), 'utf8')) as {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
  samplesSourceCommit: string;
  workSourceCommit: string;
};
assert.match(publish.samplesSourceCommit, /^[a-f0-9]{40}$/u);
assert.match(publish.workSourceCommit, /^[a-f0-9]{40}$/u);
assert.equal(
  publish.edition,
  'editions/app-' + (await readAppRelease()).version + '-' + publish.workSourceCommit.slice(0, 7),
);
assert(new URL(publish.publicUrl).pathname.endsWith(`/${publish.edition}/stories/${publish.story}/`));

const previousEditions = await readPreviousEditions(work);
const thumbnails = await readThumbnailGallery(projectRoot);
const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const manifestPath = path.join(site, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
  script: ArtifactRecord;
  source: {dsl4Script: ArtifactRecord};
  profiles: {player: {sb3: ArtifactRecord}; editor: {sb3: ArtifactRecord}};
  dsl4Offline: ArtifactRecord;
  web: {output: ArtifactRecord};
  dsl4Web: {output: ArtifactRecord};
};
const detailsTemplate = (await readFile(path.join(site, 'details.html'), 'utf8'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{thumbnailPath}}', thumbnails.href)
  .replaceAll('{{editionPath}}', path.posix.basename(publish.edition) + '/')
  .replaceAll('{{previousEditions}}', renderEditionHistory(previousEditions))
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl));
const artifacts = {
  legacyWeb: manifest.web.output,
  legacyScript: manifest.script,
  legacyPlayer: manifest.profiles.player.sb3,
  legacyEditor: manifest.profiles.editor.sb3,
  dsl4Web: manifest.dsl4Web.output,
  dsl4Script: manifest.source.dsl4Script,
  dsl4Player: manifest.dsl4Offline,
};
let details = detailsTemplate;
for (const [id, record] of Object.entries(artifacts)) {
  assert(Number.isSafeInteger(record.size) && record.size >= 0, id);
  assert.match(record.sha256, /^[a-f0-9]{64}$/u, id);
  details = details.replaceAll(`{{${id}.bytes}}`, String(record.size))
    .replaceAll(`{{${id}.size}}`, artifactSize(record.size))
    .replaceAll(`{{${id}.sha256}}`, record.sha256);
}
assert(!details.includes('{{'), 'Unresolved work detail placeholder.');
await rm(pages, {recursive: true, force: true});
await cp(path.join(projectRoot, 'site/thumbnail-history'), path.join(pages, 'media'), {recursive: true});
await thumbnails.publish(pages);
await copyUrashimaPublication(story);
for (const version of ['3', '4']) {
  await promisify(execFile)(process.execPath, ['scripts/build-urashima-workspace.ts', version], {cwd: projectRoot});
  await cp(path.join(projectRoot, '.tmp/work-packages', `urashima-${version}`), story, {recursive: true});
}
await copyFile(manifestPath, path.join(story, 'manifest.json'));

const storyHtml = (await readFile(path.join(site, 'story.html'), 'utf8'))
  .replaceAll('{{appVersion}}', (await readAppRelease()).version)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl));
assert(!storyHtml.includes('{{'), 'Unresolved story page placeholder.');
for (const match of storyHtml.matchAll(/project_url=([^"&]+)/gu)) {
  const projectUrl = decodeURIComponent(match[1]!);
  assert(projectUrl.startsWith(publish.publicUrl), 'Editor link must use the current edition.');
  const filename = projectUrl.slice(publish.publicUrl.length);
  assert.match(filename, /^[a-z0-9.-]+\.sb3$/u);
  assert((await stat(path.join(story, filename))).isFile(), `Missing editor project ${filename}`);
}

await Promise.all([
  writeFile(path.join(story, 'index.html'), storyHtml),
  copyFile(path.join(site, 'site-shell.css'), path.join(edition, 'site-shell.css')),
  copyFile(path.join(site, 'favicon.png'), path.join(edition, 'favicon.png')),
  copyFile(path.join(site, 'publication.json'), path.join(edition, 'publication.json')),
  copyFile(path.join(projectRoot, 'LICENSE'), path.join(edition, 'LICENSE')),
  writeFile(path.join(pages, '.nojekyll'), ''),
  writeFile(path.join(pages, 'index.html'), details),
]);

await retainPreviousPages(work, pages);
await publishEditionPages(pages, publish, previousEditions, 'web-4.0/index.html', {
  renderHeader: (assetBase) => renderSiteHeader({
    assetBase, site: 'turbowarp-kamishibai-samples', pathname: '/turbowarp-kamishibai-samples/',
  }),
});

for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}

const latest = await publishLatestPages(pages, `${publish.edition}/stories/${publish.story}`,
  ['urashima.sb3', 'urashima-4.0.sb3'], '浦島太郎の作品ページを開く', {galleryPath: thumbnails.href});

await publishLoaderProjects(pages, publish.publicUrl, (await readAppRelease()).version, ['dsl4-artifacts.lock.json', 'artifacts.lock.json']);
await assertPosePublication(latest);
