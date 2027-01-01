import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {strToU8, zipSync} from 'fflate';

import type {Dsl4InputsLock, Dsl4Story} from '@kubohiroya/turbowarp-kamishibai-work-tools/dsl4-story';
import {assertPoseSources, assertProjectModels, assertPublishedModel, packagedProject, readStoryAssets} from './pose-models.ts';
import {urashima4Directory} from './urashima-packages.ts';

const read = (file: string) => readFile(path.join(urashima4Directory, file), 'utf8');
const {poseModels}: Dsl4InputsLock = JSON.parse(await read('dsl4-inputs.lock.json'));
const story: Dsl4Story = await readStoryAssets(urashima4Directory, 'urashima.k4.yml');
const legacy = 'https://kubohiroya.github.io/turbowarp-kamishibai-samples/stories/urashima/pose-models/';

test('each recognition asset must use its own locked directory on the work site', () => {
  assertPoseSources(story, poseModels);
  for (const {name, output} of poseModels) {
    const changed = structuredClone(story);
    changed.assets![name]!.source = {url: legacy + path.basename(output) + '/'};
    assert.throws(() => assertPoseSources(changed, poseModels), /must use the work publication/u);
  }
});

test('checks both weights naming conventions and rejects an inconsistent manifest', async () => {
  for (const model of poseModels) await assertPublishedModel(urashima4Directory, model);
  const root = await mkdtemp(path.join(tmpdir(), 'urashima-model-'));
  try {
    const model = {...poseModels[0]!, output: '.'};
    await writeFile(path.join(root, 'model.json'), JSON.stringify({weightsManifest: [{paths: ['weights.bin']}]}));
    await assert.rejects(assertPublishedModel(root, model), {code: 'ERR_ASSERTION'});
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('checks runtime URLs by id and detects a stale editable source even with a correct manifest', () => {
  const assets = poseModels.map(({name}) => ({
    id: name, kind: 'recognitionModel', source: {type: 'remote', url: story.assets![name]!.source!.url},
  }));
  const runtime = {assets: {manifest: {assets}}};
  const components = {kubohiroyakamishibairuntime4: runtime};
  const extensionStorage = {kubohiroyakamishibai4: {components}};
  const sb3 = (source: string) => zipSync({'project.json': strToU8(JSON.stringify({extensionStorage, source}))});
  assertProjectModels(sb3(''), poseModels, 'player');
  assert.throws(() => assertProjectModels(sb3(legacy), poseModels, 'blocks'), /legacy model URL/u);
  assets[1]!.source.url = assets[0]!.source.url;
  assert.throws(() => assertProjectModels(sb3(''), poseModels, 'player'), /PoseModel2/u);
  assert.throws(() => packagedProject('<html></html>'), /Missing packaged Web project/u);
});
