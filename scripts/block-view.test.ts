import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

import {projectRoot} from './app-dependency.ts';
import {assertStoryRoundTrip} from './block-view.ts';
import {urashima4Directory} from './urashima-packages.ts';

// Run after `pnpm build`: these read the SB3 it has just built, with the App it was built by.
const appRoot = path.resolve(
  process.env.TURBOWARP_KAMISHIBAI_APP_ROOT ?? path.join(projectRoot, '../turbowarp-kamishibai-app'),
);
const built = path.join(projectRoot, '.tmp/work-packages/urashima-4');
const sb3 = await readFile(path.join(built, 'urashima-4.0.sb3'));

function changed(edit: (project: any) => void): Uint8Array {
  const archive = unzipSync(sb3);
  const project = JSON.parse(strFromU8(archive['project.json']!));
  edit(project);
  archive['project.json'] = strToU8(JSON.stringify(project));
  return zipSync(archive, {level: 0});
}
const componentOf = (project: any) =>
  project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4;

test('YAML and blocks are two displays of the same documents', async () => {
  assert.equal((await assertStoryRoundTrip(sb3, urashima4Directory, appRoot)).length, 16);
});

test('the former block edition address serves the same bytes', async () => {
  assert(sb3.equals(await readFile(path.join(built, 'urashima-blocks-4.0.sb3'))));
});

test('a block that differs from the story file is rejected', async () => {
  const edited = changed((project) => {
    const stage = project.targets.find((target: any) => target.isStage);
    const wait = Object.values<any>(stage.blocks).find(({opcode}) => opcode.endsWith('__scene'));
    wait.inputs.SCENE[1][1] = 'renamed-scene';
  });
  await assert.rejects(assertStoryRoundTrip(edited, urashima4Directory, appRoot));
});

test('a document left in the YAML display is rejected', async () => {
  const mixed = changed((project) => {
    Object.values<any>(componentOf(project).editorViews.views)[0].activeKind = 'source';
  });
  await assert.rejects(assertStoryRoundTrip(mixed, urashima4Directory, appRoot), /shown as blocks/u);
});
