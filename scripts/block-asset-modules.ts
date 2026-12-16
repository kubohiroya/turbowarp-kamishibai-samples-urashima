import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile, symlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {parse, stringify} from 'yaml';

/** Asset documents of the block edition, one per kind, in a fixed order. */
const assetModuleNames: Record<string, string> = {
  backdrop: 'backdrops',
  costume: 'costumes',
  image: 'images',
  sound: 'sounds',
  recognitionModel: 'recognition-models',
};

/**
 * Write the block-build source: the entry's asset declarations move into one document per kind,
 * included before the scene documents, so that no Stage script holds every declaration.
 *
 * The published story source stays as it is; only the block edition reads this copy. Asset
 * files stay where they are and are reached through links to their top-level folders.
 */
export async function writeBlockSourceWithAssetModules(
  storyDirectory: string,
  entryFile: string,
  directory: string,
): Promise<string> {
  const {assets, include, ...definitions} = parse(
    await readFile(path.join(storyDirectory, entryFile), 'utf8'),
  ) as Record<string, unknown> & {assets?: Record<string, unknown>; include?: string | string[]};
  assert(assets && Object.keys(assets).length > 0, `${entryFile} must declare assets.`);
  const scenes = [include ?? []].flat();
  const groups = new Map<string, Record<string, unknown>>();
  const folders = new Set<string>();
  for (const [id, asset] of Object.entries(assets)) {
    const declaration = asset as {kind?: string; file?: string};
    const name = assetModuleNames[String(declaration.kind)];
    assert(name, `Unknown asset kind ${declaration.kind} for ${id}.`);
    const filename = `assets-${name}.k4.yml`;
    if (!groups.has(filename)) groups.set(filename, {});
    groups.get(filename)![id] = asset;
    if (typeof declaration.file === 'string') {
      const [folder] = declaration.file.split('/');
      assert(folder && folder !== '..' && declaration.file.includes('/'), `Unexpected asset path ${declaration.file}.`);
      folders.add(folder);
    }
  }
  const modules = Object.values(assetModuleNames)
    .map((name) => `assets-${name}.k4.yml`)
    .filter((filename) => groups.has(filename));
  for (const filename of [...modules, entryFile])
    assert(!scenes.includes(filename), `${filename} must not replace a scene document.`);
  await mkdir(directory, {recursive: true});
  await Promise.all([
    writeFile(
      path.join(directory, entryFile),
      stringify({...definitions, include: [...modules, ...scenes]}, {lineWidth: 0}),
    ),
    ...modules.map((filename) =>
      writeFile(path.join(directory, filename), stringify({assets: groups.get(filename)}, {lineWidth: 0}))),
    ...scenes.map((filename) => {
      assert(!filename.includes('/'), `Included document ${filename} must be beside the entry.`);
      return copyFile(path.join(storyDirectory, filename), path.join(directory, filename));
    }),
    ...Array.from(folders, (folder) =>
      symlink(path.join(storyDirectory, folder), path.join(directory, folder), 'dir')),
  ]);
  return path.join(directory, entryFile);
}

/**
 * Keep each document's declarations in that document's own Stage script.
 *
 * The authoring CLI writes them as separate configuration hats, which the legacy reader collects
 * into the entry. The App helper attaches them to their documents, as the tekona build does.
 */
export async function attachConfigurationDeclarations(sb3Path: string, appRoot: string): Promise<void> {
  const {mergeKamishibaiConfigurationDeclarations} = await import(pathToFileURL(
    path.join(appRoot, 'dist/dsl4/embedded-yaml-include-views.js'),
  ).href);
  const archive = unzipSync(await readFile(sb3Path));
  archive['project.json'] = strToU8(JSON.stringify(
    mergeKamishibaiConfigurationDeclarations(JSON.parse(strFromU8(archive['project.json']!))),
  ));
  await writeFile(sb3Path, zipSync(archive, {mtime: new Date(1980, 0, 1)}));
}
