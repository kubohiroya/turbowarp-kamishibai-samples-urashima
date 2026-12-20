// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {runtimeReference} from './kamishibai-loader.ts';
import assets from '../runtime-assets.json' with {type: 'json'};

type Profile = keyof typeof assets;

export function pinnedRuntime(version: string, profile: Profile) {
  const asset = assets[profile];
  const spec = runtimeReference(version, profile, asset.sha256);
  assert.equal(asset.url, spec.source.url, 'The runtime lock does not match the selected App release');
  return spec;
}

export function identifyRuntime(version: string, hash: string) {
  for (const profile of Object.keys(assets) as Profile[]) {
    const spec = pinnedRuntime(version, profile);
    if (spec.sha256 === hash) return spec;
    // The historical build lacks capability comments. Only accept the verified byte pair.
    if (hash === '84a662387c5557aaa4d3276271de59044cf5400c7b62717326b8ee62ddf24a8b' &&
        spec.sha256 === '6c8e375f627edc85d6b19cf46c56808d38ca25172f052e7d1af0463d8a34c666') return spec;
  }
  throw new Error('Unrecognised App build');
}

export async function readRuntime(root: string, version: string, profile: Profile) {
  const spec = pinnedRuntime(version, profile);
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@kubohiroya/turbowarp-kamishibai-app');
  assert.equal(pkg.version, version);
  const file = spec.source.url.split('@' + version + '/')[1]!;
  const bytes = await readFile(path.join(root, file));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), spec.sha256);
  return {spec, source: bytes.toString('utf8'), record: {profile, size: bytes.length, sha256: spec.sha256, url: spec.source.url}};
}
