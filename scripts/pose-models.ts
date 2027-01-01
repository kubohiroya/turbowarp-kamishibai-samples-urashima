import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {strFromU8, unzipSync} from 'fflate';
import {parse} from 'yaml';

import type {Dsl4InputsLock, Dsl4PoseModelRecord, Dsl4Story} from '@kubohiroya/turbowarp-kamishibai-work-tools/dsl4-story';
import {assertArtifact} from '@kubohiroya/turbowarp-kamishibai-work-tools/latest-pages';
import {urashima4Directory} from './urashima-packages.ts';

const latest = 'https://kubohiroya.github.io/turbowarp-kamishibai-samples-urashima/latest/';

/** The declarations live in one document per kind, so read the entry and everything it includes. */
export async function readStoryAssets(directory: string, entryFile: string): Promise<Dsl4Story> {
  const read = async (filename: string) =>
    parse(await readFile(path.join(directory, filename), 'utf8'), {uniqueKeys: true}) as Dsl4Story;
  const entry = await read(entryFile);
  const documents = [entry, ...await Promise.all([entry.include ?? []].flat().map((name) => read(name as string)))];
  const assets: NonNullable<Dsl4Story['assets']> = {};
  for (const document of documents)
    for (const [id, asset] of Object.entries(document.assets ?? {})) {
      assert(!Object.hasOwn(assets, id), `Asset ${id} is declared twice.`);
      assets[id] = asset;
    }
  return {assets};
}

export function assertPoseSources(story: Dsl4Story, models: Dsl4PoseModelRecord[]): void {
  const assets = Object.entries(story.assets ?? {}).filter(([, asset]) => asset.kind === 'recognitionModel');
  assert.equal(models.length, 3);
  assert.equal(new Set(models.map(model => model.output)).size, 3);
  assert.deepEqual(assets.map(([name]) => name).sort(), models.map(model => model.name).sort());
  for (const {name, output} of models) {
    assert.match(output, /^pose-models\/[a-z0-9]+$/u);
    const asset = story.assets![name]!;
    assert.equal(asset.delivery, 'remote', name);
    assert.equal(asset.source?.url, latest + output + '/', name + ' must use the work publication');
  }
}

export async function assertPublishedModel(directory: string, model: Dsl4PoseModelRecord): Promise<void> {
  const {output, files} = model;
  const root = path.join(directory, output);
  const {weightsManifest} = JSON.parse(await readFile(path.join(root, 'model.json'), 'utf8'));
  const weights: string[] = weightsManifest.flatMap((group: {paths: string[]}) => group.paths);
  assert.equal(weights.length, 1, output);
  assert.match(weights[0]!, /^(?:\.\/)?[a-z0-9.-]+\.bin$/u, output);
  const expected = ['metadata.json', 'model.json', weights[0]!.replace(/^\.\//u, '')];
  assert.deepEqual(files.map(file => file.path).sort(), expected.sort(), output);
  for (const file of files) await assertArtifact(directory, {...file, path: output + '/' + file.path});
  const metadata = JSON.parse(await readFile(path.join(root, 'metadata.json'), 'utf8'));
  assert.equal(metadata.packageName, '@teachablemachine/pose', output);
}

// Packager 3.13 stores the SB3 in padded Base85 chunks. Never evaluate the HTML.
export function packagedProject(html: string): Buffer {
  const chunks: Buffer[] = [];
  for (const [, data, length] of html.matchAll(/<script data="([^"]+)">decodeChunk\((\d+)\)/gu)) {
    const encoded = data!.replaceAll('(', '<').replaceAll(')', '>');
    assert.equal(encoded.length % 5, 0);
    const decoded = Buffer.alloc(encoded.length / 5 * 4);
    for (let i = 0; i < encoded.length; i += 5) {
      let value = 0;
      for (let j = 4; j >= 0; j--) value = value * 85 + encoded.charCodeAt(i + j) - 42;
      decoded.writeUInt32LE(value, i / 5 * 4);
    }
    assert(Number(length) <= decoded.length && decoded.length - Number(length) < 4);
    chunks.push(decoded.subarray(0, Number(length)));
  }
  assert(chunks.length, 'Missing packaged Web project');
  return Buffer.concat(chunks);
}

export function assertProjectModels(bytes: Uint8Array, models: Dsl4PoseModelRecord[], label: string): void {
  const project = unzipSync(bytes, {filter: file => file.name === 'project.json'})['project.json'];
  assert(project, label + ' missing project.json');
  const source = strFromU8(project);
  const component = JSON.parse(source).extensionStorage?.kubohiroyakamishibai4
    ?.components?.kubohiroyakamishibairuntime4;
  assert(component, label + ' missing runtime component');
  type Entry = {id: string; kind: string; source: {type: string; url: string}};
  const assets: Entry[] = component.assets.manifest.assets;
  const poses = assets.filter(asset => asset.kind === 'recognitionModel');
  assert.equal(poses.length, models.length, label);
  for (const {name, output} of models) {
    const pose = poses.find(asset => asset.id === name);
    assert.equal(pose?.source.type, 'remote', label + ' ' + name);
    assert.equal(pose?.source.url, latest + output + '/', label + ' ' + name);
  }
  // The editable YAML and block declarations can retain old URLs independently of the runtime.
  assert(!source.includes('/turbowarp-kamishibai-samples/stories/urashima/pose-models/'),
    label + ' still contains the legacy model URL');
}

export async function assertPosePublication(directory: string): Promise<void> {
  const {poseModels: models}: Dsl4InputsLock = JSON.parse(
    await readFile(path.join(urashima4Directory, 'dsl4-inputs.lock.json'), 'utf8'),
  );
  assertPoseSources(await readStoryAssets(directory, 'urashima.k4.yml'), models);
  for (const model of models) await assertPublishedModel(directory, model);
  for (const file of ['urashima-4.0.sb3', 'urashima-blocks-4.0.sb3']) {
    assertProjectModels(await readFile(path.join(directory, file)), models, file);
  }
  const web = 'web-4.0/index.html';
  assertProjectModels(packagedProject(await readFile(path.join(directory, web), 'utf8')), models, web);
}
