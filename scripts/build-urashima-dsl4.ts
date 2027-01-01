import {installReturnToTitle} from './install-return-to-title.ts';
import {urashima4Directory, urashimaReleaseDirectory} from './urashima-packages.ts';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {createDeterministicSb3, importSb3} from '@kubohiroya/sb3-toolchain';
import {strFromU8, unzipSync} from 'fflate';

import {appBasePath} from './app-dependency.ts';
import {readDsl4StoryConfig} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';
import {assertStoryRoundTrip, showStoryAsBlocks} from './block-view.ts';
import {appCheckoutDirectory, resolveAppCheckout} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-checkout';
import type {Dsl4ArtifactLock, Dsl4PoseModelRecord, Dsl4Story} from '@kubohiroya/turbowarp-kamishibai-work-tools/dsl4-story';
import type {ScratchProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project';
import {verifyStructuredBlockSource} from './verify-structured-block-source.ts';
import type {Dsl4Limits} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';
import {assertPoseSources, readStoryAssets} from './pose-models.ts';
import {ensureUrashimaDsl4Inputs} from './update-urashima-dsl4-inputs.ts';
import {assertSameBytes} from '@kubohiroya/turbowarp-kamishibai-work-tools/same-bytes';
import {arrangeSb3} from './arrange-sb3.ts';
import {placeSettingsHats} from './settings-hat-layout.ts';
import {layOutStageScripts, stageLayoutPath} from '@kubohiroya/turbowarp-kamishibai-work-tools/stage-layout';
import {requireFresh} from '@kubohiroya/turbowarp-kamishibai-work-tools/artifact-freshness';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const storyDirectory = urashima4Directory;
const artifactLockPath = path.join(storyDirectory, 'dsl4-artifacts.lock.json');
const defaultKamishibaiRoot = path.resolve(projectRoot, '../turbowarp-kamishibai-app');
const kamishibaiRootEnvironmentName = 'TURBOWARP_KAMISHIBAI_APP_ROOT';

function sha256(contents: Uint8Array | string): string {
  return createHash('sha256').update(contents).digest('hex');
}

function commandResult(
  command: string,
  arguments_: readonly string[],
  options: {cwd?: string} = {},
): string {
  const result = spawnSync(command, [...arguments_], {encoding: 'utf8', ...options});
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${result.status}): ${command} ${arguments_.join(' ')}\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout.trim();
}

export interface BuildUrashimaDsl4Options {
  kamishibaiRoot?: string;
  publishedOutputPath?: string;
  verifyCommittedOutput?: boolean;
  writeLock?: boolean;
}

function parseArguments(arguments_: readonly string[]): BuildUrashimaDsl4Options {
  let kamishibaiRoot = path.resolve(
    process.env[kamishibaiRootEnvironmentName] ?? defaultKamishibaiRoot,
  );
  let writeLock = false;
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--write-lock') writeLock = true;
    else if (argument === '--kamishibai-root') {
      index += 1;
      const value = arguments_[index];
      assert(value, '--kamishibai-root requires a directory.');
      kamishibaiRoot = path.resolve(value);
    } else throw new Error(`Unknown argument: ${argument}`);
  }
  return {kamishibaiRoot, writeLock};
}

async function writeAtomically(outputPath: string, contents: Uint8Array): Promise<void> {
  await mkdir(path.dirname(outputPath), {recursive: true});
  const temporaryPath = `${outputPath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, contents);
  await rename(temporaryPath, outputPath);
}

function inspectStory(document: Dsl4Story, models: Dsl4PoseModelRecord[]): {assetCount: number; remoteAssetCount: number} {
  const entries = Object.entries(document.assets ?? {});
  const assets = entries.map(([, asset]) => asset);
  assert(assets.length > 0, 'The story must declare assets.');
  assert(
    assets.every((asset) => typeof asset === 'object' && asset !== null && !Array.isArray(asset)),
    'Every DSL 4.0 Urashima asset must use an explicit mapping declaration.',
  );
  const remoteAssets = assets.filter(
    (asset) => asset.delivery === 'remote' || asset.source !== undefined,
  );
  // Keep the 17.7 MB of weights outside the SB3, at the work's stable URLs.
  assertPoseSources(document, models);
  assert.equal(remoteAssets.length, 3, 'Only the three pose models may be named by address.');
  assert(
    remoteAssets.every((asset) => asset.kind === 'recognitionModel' && asset.file === undefined),
    'A remotely delivered Urashima asset must be a recognition model with no embedded file.',
  );
  for (const [id, asset] of entries) {
    if (remoteAssets.includes(asset)) continue;
    // Costumes, backdrops and sounds are the project's own; only an image has no Scratch slot.
    if (asset.kind === 'image') assert(typeof asset.file === 'string' && asset.file.length > 0, id);
    else assert(asset.file === undefined && asset.name === id, `${id} must name the project's own material.`);
  }
  return {assetCount: assets.length, remoteAssetCount: remoteAssets.length};
}

function inspectProject(sb3Bytes: Uint8Array): {
  archiveEntryCount: number;
  embeddedFileCount: number;
  targetNames: string[];
} {
  const archive = unzipSync(new Uint8Array(sb3Bytes));
  const project = JSON.parse(strFromU8(archive['project.json'] as Uint8Array)) as ScratchProject;
  const requiredTargets = ['Stage', 'Urashima', 'Turtle', 'Princess', 'Fish', 'Narration'];
  for (const name of requiredTargets) {
    assert.equal(
      project.targets.filter((target) => target.name === name).length,
      1,
      `Generated project must contain one ${name} target.`,
    );
  }
  assert(project.extensions?.includes('kubohiroyakamishibai4'));
  const runtimeUrl = project.extensionURLs?.kubohiroyakamishibai4;
  assert.equal(typeof runtimeUrl, 'string');
  assert(runtimeUrl?.startsWith('data:'));
  const component =
    project.extensionStorage?.kubohiroyakamishibai4?.components?.kubohiroyakamishibairuntime4;
  assert(component, 'DSL 4.0 runtime component is missing.');
  assert.equal(
    component.application?.mode,
    'story',
    'The named document root must start the story.',
  );
  assert(component.source.text.length > 0, 'The canonical runtime projection must be present.');
  verifyStructuredBlockSource(project, component.source.text, archive);
  return {
    archiveEntryCount: Object.keys(archive).length,
    embeddedFileCount: component.assets.files.length,
    targetNames: project.targets.map((target) => target.name),
  };
}

async function canonicalizeSb3(inputPath: string, sourceDirectory: string): Promise<Buffer> {
  await importSb3({inputPath, outputDirectory: sourceDirectory});
  const first = await createDeterministicSb3(sourceDirectory);
  const second = await createDeterministicSb3(sourceDirectory);
  assertSameBytes(
    Buffer.from(first.archive),
    Buffer.from(second.archive),
    `${inputPath} is not reproducible from one source directory.`,
  );
  return Buffer.from(first.archive);
}

export interface BuildUrashimaDsl4Result {
  archive: Buffer;
  artifactLock: Dsl4ArtifactLock;
  embeddedFileCount: number;
  outputPath: string;
}

export async function buildUrashimaDsl4({
  kamishibaiRoot = path.resolve(
    process.env[kamishibaiRootEnvironmentName] ?? defaultKamishibaiRoot,
  ),
  publishedOutputPath,
  verifyCommittedOutput = true,
  writeLock = false,
}: BuildUrashimaDsl4Options = {}): Promise<BuildUrashimaDsl4Result> {
  const config = await readDsl4StoryConfig(storyDirectory);
  const blockAuthoring = resolveAppCheckout(appCheckoutDirectory(projectRoot), {...config.blockAuthoring, runtime: config.runtime});
  assert.equal(config.formatVersion, 1);
  const {lock} = await ensureUrashimaDsl4Inputs();

  const runtimeCommit = commandResult('git', ['rev-parse', 'HEAD'], {cwd: kamishibaiRoot});
  assert.equal(
    runtimeCommit,
    config.runtime.commit,
    'TurboWarp-Kamishibai checkout differs from app-release.json.',
  );
  assert.equal(
    commandResult('git', ['status', '--porcelain'], {cwd: kamishibaiRoot}),
    '',
    'TurboWarp-Kamishibai checkout must be clean.',
  );
  const basePath = appBasePath(config.runtime.version as string);
  const baseBytes = await readFile(basePath);
  assert.equal(baseBytes.length, config.runtime.baseSize);
  assert.equal(sha256(baseBytes), config.runtime.baseSha256);

  const sourcePath = path.join(storyDirectory, 'urashima.k4.yml');
  const sourceBytes = await readFile(sourcePath);
  const story = inspectStory(await readStoryAssets(storyDirectory, 'urashima.k4.yml'), lock.poseModels);
  const outputPath = path.join(urashimaReleaseDirectory, config.output);
  const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'urashima-dsl4-'));
  try {
    const baseSourceDirectory = path.join(temporaryDirectory, 'base-source');
    await importSb3({inputPath: basePath, outputDirectory: baseSourceDirectory});
    const baseWithActors = await createDeterministicSb3(baseSourceDirectory, {
      allowedAssetRoots: [storyDirectory],
      projectAssetsPath: path.join(storyDirectory, config.projectAssets),
    });
    const actorBasePath = path.join(temporaryDirectory, 'actor-base.sb3');
    const builtPath = path.join(temporaryDirectory, 'runtime-built.sb3');
    await writeFile(actorBasePath, installReturnToTitle(baseWithActors.archive));

    const builderCli = path.join(kamishibaiRoot, 'bin/turbowarp-kamishibai.mjs');
    const limits = config.limits as Dsl4Limits;
    commandResult(
      process.execPath,
      [
        builderCli,
        'build-dsl4',
        '--embedded-source-documents',
        '--base',
        actorBasePath,
        '--project-root',
        storyDirectory,
        '--source-manifest',
        path.join(storyDirectory, config.sourceManifest as string),
        '--output',
        builtPath,
        '--control-profile',
        'production',
        '--channel',
        'bundled',
        '--max-source-bytes',
        String(limits.maxSourceBytes),
        '--max-asset-file-bytes',
        String(limits.maxAssetFileBytes),
        '--max-asset-files',
        String(limits.maxAssetFiles),
        '--max-total-asset-bytes',
        String(limits.maxTotalAssetBytes),
        '--replace-existing',
      ],
      {cwd: kamishibaiRoot},
    );

    const blocksPath = path.join(temporaryDirectory, 'block-view.sb3');
    await writeFile(blocksPath, await showStoryAsBlocks(await readFile(builtPath), kamishibaiRoot));
    const canonicalBytes = await layOutStageScripts(
      await canonicalizeSb3(blocksPath, path.join(temporaryDirectory, 'final-source')),
      {layoutPath: stageLayoutPath(storyDirectory, config.output), writeLock, arrange: arrangeSb3, placeScripts: placeSettingsHats},
    );
    const project = inspectProject(canonicalBytes);
    await assertStoryRoundTrip(canonicalBytes, storyDirectory, kamishibaiRoot);
    // The former block edition's address keeps working and serves the same bytes.
    const blocksOutputPath = path.join(urashimaReleaseDirectory, config.blocksOutput as string);
    const toolchainPackage = JSON.parse(
      await readFile(
        path.join(projectRoot, 'node_modules/@kubohiroya/sb3-toolchain/package.json'),
        'utf8',
      ),
    ) as {version: string};
    const artifactLock: Dsl4ArtifactLock = {
      formatVersion: 1,
      runtime: config.runtime,
      blockAuthoring: blockAuthoring.identity,
      sb3Toolchain: {
        package: '@kubohiroya/sb3-toolchain',
        version: toolchainPackage.version,
      },
      source: {
        path: 'urashima.k4.yml',
        size: sourceBytes.length,
        sha256: sha256(sourceBytes),
        assetCount: story.assetCount,
        remoteAssetCount: story.remoteAssetCount,
      },
      output: {
        path: config.output,
        size: canonicalBytes.length,
        sha256: sha256(canonicalBytes),
        archiveEntryCount: project.archiveEntryCount,
        targetNames: project.targetNames,
      },
      blocksOutput: {
        path: config.blocksOutput as string,
        size: canonicalBytes.length,
        sha256: sha256(canonicalBytes),
        archiveEntryCount: project.archiveEntryCount,
        targetNames: project.targetNames,
      },
    };
    if (writeLock) {
      await writeAtomically(outputPath, canonicalBytes);
      await writeAtomically(blocksOutputPath, canonicalBytes);
      await writeAtomically(
        artifactLockPath,
        Buffer.from(`${JSON.stringify(artifactLock, null, 2)}\n`),
      );
    } else {
      await requireFresh(async () =>
        assert.deepEqual(
          artifactLock,
          JSON.parse(await readFile(artifactLockPath, 'utf8')),
          'dsl4-artifacts.lock.json is stale; run pnpm update:urashima-dsl4.',
        ),
      );
      if (verifyCommittedOutput) {
        await requireFresh(async () =>
          assertSameBytes(
            canonicalBytes,
            await readFile(outputPath),
            'urashima-4.0.sb3 is stale; run pnpm update:urashima-dsl4.',
          ),
        );
        await requireFresh(async () =>
          assertSameBytes(
            canonicalBytes,
            await readFile(blocksOutputPath),
            `${config.blocksOutput} is stale; run pnpm update:urashima-dsl4.`,
          ),
        );
      }
    }
    if (publishedOutputPath) {
      await writeAtomically(publishedOutputPath, canonicalBytes);
      await writeAtomically(
        path.join(path.dirname(publishedOutputPath), config.blocksOutput as string),
        canonicalBytes,
      );
    }
    return {
      archive: canonicalBytes,
      artifactLock,
      embeddedFileCount: project.embeddedFileCount,
      outputPath: publishedOutputPath ?? outputPath,
    };
  } finally {
    await rm(temporaryDirectory, {recursive: true, force: true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await buildUrashimaDsl4(parseArguments(process.argv.slice(2)));
  process.stdout.write(
    `Built ${path.relative(projectRoot, result.outputPath)} (${result.artifactLock.output.size} bytes, sha256 ${result.artifactLock.output.sha256}).\n`,
  );
}
