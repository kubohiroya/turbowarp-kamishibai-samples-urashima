// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {identifyRuntime} from './release-runtime.ts';
import {bindRuntime} from './kamishibai-loader.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const legacy = '487f0bd78fdb8e3d715968414ef943952af71f27bbaeb7ebc66ba6c1ee152e5d';

export function loaderProject(input: Uint8Array, version: string) {
  const files = unzipSync(input);
  const project = JSON.parse(strFromU8(files['project.json']!));
  const old = version === '3.2.5';
  const id = old ? 'kubohiroyakamishibairuntime' : 'kubohiroyakamishibai4';
  const url = project.extensionURLs?.[id];
  const manifest = project.turboWarpPlus?.extensions;
  const entry = manifest?.find((item: {id: string}) => item.id === id);
  let hash: string;
  if (entry) {
    assert.equal(url, undefined);
    assert.equal(entry.version, version);
    assert.equal(entry.source.type, 'embedded-file');
    assert.equal(entry.source.path, 'extensions/' + id + '.js');
    hash = sha(files[entry.source.path]!);
    assert.equal(hash, entry.sha256);
    delete files[entry.source.path];
    manifest.splice(manifest.indexOf(entry), 1);
  } else {
    assert.match(url, /^data:(?:text|application)\/javascript;base64,/u);
    hash = sha(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  }
  assert(!files['extensions/' + id + '.js']);
  if (old) assert.equal(hash, legacy);
  const runtime = old ? {
    id, execution: 'unsandboxed', sha256: legacy,
    source: {type: 'remote-cacheable', url: 'https://cdn.jsdelivr.net/gh/kubohiroya/turbowarp-kamishibai-app@v3.2.5/app/extensions/kubohiroyakamishibairuntime.js'},
  } : identifyRuntime(version, hash);
  bindRuntime(project, {...entry, ...runtime});
  files['project.json'] = strToU8(JSON.stringify(project));
  return {runtime, bytes: zipSync(files, {mtime: new Date(1980, 0, 1)})};
}

// Keep release archives and Web inputs intact. Give each derived SB3 a separate content URL.
export async function publishLoaderProjects(pages: string, publicUrl: string, version: string, locks: string[]) {
  const latest = path.join(pages, 'latest');
  const site = new URL(publicUrl);
  const current = site.pathname.slice(site.pathname.indexOf('/editions/') + 1);
  assert(current.startsWith('editions/'));
  const root = new URL(site.pathname.slice(0, -current.length), site);
  const index = path.join(pages, 'index.html');
  let html = await readFile(index, 'utf8');
  for (const filename of locks) {
    const lockPath = path.join(latest, filename);
    const lock = JSON.parse(await readFile(lockPath, 'utf8'));
    const old = filename === 'artifacts.lock.json';
    const app = old ? lock.builder.version : lock.runtime.version;
    assert.equal(app, old ? '3.2.5' : version);
    const player = lock.profiles?.player ?? lock.output;
    const outputs = old ? [{...player.sb3, path: player.outputName + '.sb3'}] :
      [lock.playback, lock.output, lock.blocks, lock.blocksOutput,
        ...Object.values(lock.outputs ?? {}), ...Object.values(lock.workshopBlocks ?? {})];
    lock.deliveries = {};
    for (const artifact of outputs) {
      if (!artifact?.path?.endsWith('.sb3')) continue;
      const name = artifact.path;
      assert.match(name, /^[a-z0-9][a-z0-9.-]*\.sb3$/u);
      const target = path.join(latest, name);
      const input = await readFile(target);
      assert.equal(input.length, artifact.size, name);
      assert.equal(sha(input), artifact.sha256, name);
      const {bytes, runtime} = loaderProject(input, app);
      const digest = sha(bytes);
      const relative = 'projects/' + digest + '/' + name;
      const output = path.join(pages, relative);
      await mkdir(path.dirname(output), {recursive: true});
      await writeFile(output, bytes);
      await copyFile(output, target);
      assert.equal(sha(await readFile(target)), digest);
      lock.deliveries[name] = {path: name, sha256: digest, size: bytes.length, inputSha256: artifact.sha256, runtime};
      html = html.replaceAll(encodeURIComponent(publicUrl + name), encodeURIComponent(new URL(relative, root).href))
        .replaceAll(current + name, relative);
    }
    assert(Object.keys(lock.deliveries).length > 0);
    await writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n');
  }
  await writeFile(index, html);
}
