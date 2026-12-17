import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {renderSiteHeader} from '@kubohiroya/turbowarp-kamishibai-site-navigation';

import type {PreviousEdition} from './previous-pages.ts';

interface Publication {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
}

function archiveFor(record: PreviousEdition) {
  assert(record.archive, record.edition + ' must have a published archive.');
  return record.archive;
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function renderEditionHistory(history: readonly PreviousEdition[]): string {
  return [...history].reverse().map((record) => {
    const archive = archiveFor(record);
    const id = path.posix.basename(record.edition);
    const gallery = record.edition.startsWith('media/');
    const href = gallery ? archive.url : id + '/';
    const label = gallery ? '場面画像の保存版 ' + id : id;
    return '<li><a href="' + href + '">' + label + '</a><span class="work-formats__note">ZIP '
      + Math.round(archive.size / 1e6) + ' MB・SHA-256 ' + archive.sha256.slice(0, 12) + '…</span></li>';
  }).join('\n          ');
}

function editionPage(title: string, editionId: string, publicUrl: string, assetBase: string, content: string): string {
  const header = renderSiteHeader({
    assetBase,
    site: 'turbowarp-kamishibai-samples',
    pathname: '/turbowarp-kamishibai-samples/',
  });
  const heading = escapeHtml(title) + '（' + editionId + '）';
  return '<!doctype html>\n<html lang="ja">\n<head>\n'
    + '  <meta charset="utf-8">\n'
    + '  <meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '  <title>' + heading + '</title>\n'
    + '  <link rel="canonical" href="' + publicUrl + '">\n'
    + '  <link rel="stylesheet" href="' + assetBase + 'site-shell.css">\n'
    + '  <style>body{font:1rem/1.65 system-ui,sans-serif;margin:0}main{max-width:44rem;margin:3rem auto;padding:0 1rem}code{overflow-wrap:anywhere}</style>\n'
    + '</head>\n<body>\n  <a class="skip-link" href="#main-content">本文へ移動</a>\n'
    + header + '\n  <main id="main-content">\n'
    + '    <p><a href="../">作品紹介へ</a></p>\n'
    + '    <h1>' + heading + '</h1>\n'
    + content
    + '    <p><a href="metadata.json">この版のメタデータ（JSON）</a></p>\n'
    + '  </main>\n'
    + '  <footer class="site-footer" data-site-footer-version="1"><div class="site-footer__inner">\n'
    + '    <a class="site-footer__rights" href="https://kubohiroya.github.io/turbowarp-kamishibai-samples/licenses/">ライセンス・権利表示</a>\n'
    + '  </div></footer>\n</body>\n</html>\n';
}

export async function publishEditionPages(
  pages: string,
  publication: Publication,
  history: readonly PreviousEdition[],
  webEntryPoint: string,
): Promise<void> {
  const storySuffix = publication.publicUrl.slice(publication.publicUrl.indexOf('/' + publication.edition + '/') + publication.edition.length + 1);
  assert(storySuffix.startsWith('/') && storySuffix.endsWith('/'), 'publicUrl must contain its edition.');
  const siteUrl = new URL(publication.publicUrl.slice(0, publication.publicUrl.length - storySuffix.length - publication.edition.length));
  const currentId = path.posix.basename(publication.edition);
  const work = {id: publication.story, title: publication.title};
  const assetBase = '../' + publication.edition + '/';

  async function writePage(editionId: string, metadata: object, content: string) {
    const directory = path.join(pages, editionId);
    const publicUrl = new URL(editionId + '/', siteUrl).href;
    await mkdir(directory, {recursive: true});
    await Promise.all([
      writeFile(path.join(directory, 'index.html'), editionPage(work.title, editionId, publicUrl, assetBase, content)),
      writeFile(path.join(directory, 'metadata.json'), JSON.stringify({versionId: editionId, work, publicUrl, ...metadata}, null, 2) + '\n'),
    ]);
  }

  await writePage(currentId, {status: 'published', publication},
    '    <p><a href="' + escapeHtml(publication.publicUrl) + '">この版の再生・編集・ダウンロード</a></p>\n');

  for (const record of history) {
    if (!record.edition.startsWith('editions/')) continue;
    const archive = archiveFor(record);
    const versionId = path.posix.basename(record.edition);
    assert.notEqual(versionId, currentId, 'The current work edition cannot also be archived.');
    const publishedPath = record.edition + storySuffix;
    const originalPublication = record.repository.slice(0, -4) + '/blob/' + record.commit
      + '/' + record.edition + '/publication.json';
    const entryPoint = publishedPath + webEntryPoint;
    const legacyUrl = new URL(publishedPath, siteUrl).href;
    const retainedPage = record.retainUrl ? legacyUrl : undefined;
    const content = '    <p>この版は GitHub Release の ZIP で保存しています。</p>\n'
      + '    <p><a href="' + archive.url + '">保存版の ZIP をダウンロード</a>（'
      + (archive.size / 1e6).toFixed(1) + ' MB）</p>\n'
      + '    <p>展開後に <code>' + entryPoint + '</code> を開くと、この版を再生できます。</p>\n'
      + '    <p>ZIP の SHA-256 <code>' + archive.sha256 + '</code></p>\n'
      + '    <p><a href="' + originalPublication + '">公開当時のメタデータ</a></p>\n'
      + (retainedPage ? '    <p><a href="' + retainedPage + '">この版のオンライン公開ページ</a></p>\n' : '');
    await writePage(versionId, {
      status: 'archived',
      archive: {...archive, entryPoint},
      snapshot: {repository: record.repository, commit: record.commit, publicationUrl: originalPublication},
      onlineWorkPage: retainedPage,
    }, content);

    if (record.retainUrl) continue;
    const canonicalUrl = new URL(versionId + '/', siteUrl).href;
    const redirect = '<!doctype html><html lang="ja"><meta charset="utf-8">'
      + '<meta http-equiv="refresh" content="0; url=' + canonicalUrl + '">'
      + '<link rel="canonical" href="' + canonicalUrl + '"><title>保存版のご案内</title>'
      + '<p><a href="' + canonicalUrl + '">保存版のご案内</a></p></html>\n';
    const previousPage = path.join(pages, publishedPath);
    await mkdir(previousPage, {recursive: true});
    await Promise.all([
      writeFile(path.join(previousPage, 'index.html'), redirect, {flag: 'wx'}),
      ...(publishedPath === record.edition + '/' ? [] : [writeFile(path.join(pages, record.edition, 'index.html'), redirect, {flag: 'wx'})]),
    ]);
  }
}
