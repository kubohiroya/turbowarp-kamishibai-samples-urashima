/**
 * One story SB3, shown as script blocks.
 *
 * The YAML documents beside the story are the only source. build-dsl4 embeds them unchanged, and the
 * App records the block view of every document. YAML and blocks are therefore two displays of the
 * same documents.
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

import type {ScratchProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project';
import {loadWorkSb3, readAppRelease} from './app-dependency.ts';
import {readRuntime} from './release-runtime.ts';

const runtimeId = 'kubohiroyakamishibai4';

const readProject = (archive: Record<string, Uint8Array>) =>
  JSON.parse(strFromU8(archive['project.json']!)) as ScratchProject;

/** Show every document as script blocks and carry the App's authoring runtime. */
export async function showStoryAsBlocks(input: Uint8Array, appRoot: string): Promise<Buffer> {
  const {showScriptAsBlocks} = await loadWorkSb3(appRoot);
  const archive = unzipSync(await showScriptAsBlocks(input));
  const project = readProject(archive);
  // The playback runtime that build-dsl4 installs has no block forms, previews or editing schema.
  const runtime = await readRuntime(appRoot, (await readAppRelease()).version, 'narrative');
  assert(project.extensionURLs?.[runtimeId], 'The story SB3 must declare its runtime.');
  project.extensionURLs[runtimeId] =
    `data:text/javascript;base64,${Buffer.from(runtime.source, 'utf8').toString('base64')}`;
  archive['project.json'] = strToU8(JSON.stringify(project));
  return Buffer.from(zipSync(archive, {level: 6, mtime: new Date(1980, 0, 1)}));
}

/**
 * Prove that both displays hold the same story: every document is shown as blocks, the embedded YAML
 * is the file in `storyDirectory`, and the blocks read back as the same story.
 */
export async function assertStoryRoundTrip(
  input: Uint8Array,
  storyDirectory: string,
  appRoot: string,
): Promise<string[]> {
  const {assertShownAsBlocks, assertStoryBlocks} = await loadWorkSb3(appRoot);
  const project = readProject(unzipSync(input));
  assertShownAsBlocks(project);
  const component = project.extensionStorage?.kubohiroyakamishibai4?.components
    ?.kubohiroyakamishibairuntime4 as unknown as {
      sourceDocuments: {entryPath: string; files: Record<string, {source: string}>};
    };
  const {entryPath, files} = component.sourceDocuments;
  const filenames = Object.keys(files).sort();
  for (const filename of filenames) {
    const source = await readFile(path.join(storyDirectory, filename), 'utf8');
    assert(files[filename]!.source === source, `${filename}: the embedded YAML differs from the story file.`);
  }
  await assertStoryBlocks(input, files[entryPath]!.source, {storyDirectory});
  return filenames;
}
