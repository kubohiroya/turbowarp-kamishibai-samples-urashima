import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {projectRoot, vendoredExtensionsDirectory} from './app-dependency.ts';
import {requireFresh} from '@kubohiroya/turbowarp-kamishibai-work-tools/artifact-freshness';
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';
import {buildUrashima} from './build-urashima.ts';
import {buildUrashimaDsl4} from './build-urashima-dsl4.ts';
import {readDsl4StoryConfig} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';
import {urashima3Directory, urashima4Directory} from './urashima-packages.ts';
import type {ArtifactsLock} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';

const [edition, ...options] = process.argv.slice(2);
// --write-lock regenerates the edition's artifacts and locks instead of comparing them:
// DSL 3.2 is pnpm update:artifacts-lock, DSL 4.0 is pnpm update:urashima-dsl4.
const writeLock = options.includes('--write-lock');
assert(
  (edition === '3' || edition === '4') && options.every((option) => option === '--write-lock'),
  'Usage: build-urashima-workspace.ts 3|4 [--write-lock]',
);
const outputSampleDirectory = path.join(projectRoot, '.tmp/work-packages', `urashima-${edition}`);

if (edition === '3' && writeLock) {
  const {config, profileLocks, results} = await buildUrashima(outputSampleDirectory, {
    verifyArtifacts: false,
  });
  const player = results.player!;
  const web = await buildPackagedWeb({
    vendoredExtensionsDirectory,
    inputSb3Path: player.outputPaths[player.manifest.outputs.sb3.filename]!,
    outputSampleDirectory,
    rawWebConfig: config.web,
  });
  assert(web.enabled, 'The DSL 3.2 Web version must be enabled.');
  const lockPath = path.join(urashima3Directory, config.artifactsLock);
  // storyDate is kept from the existing lock: nothing in this repository derives it any more.
  const previous = JSON.parse(await readFile(lockPath, 'utf8').catch(() => '{}')) as ArtifactsLock;
  const lock: ArtifactsLock = {
    formatVersion: 2,
    builder: {
      package: config.builder.package,
      version: config.builder.version,
      commit: config.builder.commit,
    },
    ...(previous.storyDate ? {storyDate: previous.storyDate} : {}),
    profiles: profileLocks,
    web: {
      packager: {package: web.packager.package, version: web.packager.version},
      input: web.input,
      output: web.output,
    },
  };
  const script = await readFile(player.outputPaths[player.manifest.outputs.script.filename]!);
  await Promise.all([
    writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`),
    writeFile(path.join(urashima3Directory, 'urashima.txt'), script),
  ]);
} else if (edition === '3') {
  const {artifactsLock, config, results} = await buildUrashima(outputSampleDirectory);
  const player = results.player!;
  assert(artifactsLock?.web);
  await buildPackagedWeb({
    vendoredExtensionsDirectory,
    inputSb3Path: player.outputPaths[player.manifest.outputs.sb3.filename]!,
    outputSampleDirectory,
    rawWebConfig: config.web,
    expectedInput: artifactsLock.web.input,
    expectedOutput: artifactsLock.web.output,
  });
} else {
  const config = await readDsl4StoryConfig(urashima4Directory);
  const {outputPath} = await buildUrashimaDsl4({
    publishedOutputPath: path.join(outputSampleDirectory, config.output),
    writeLock,
  });
  const web = await buildPackagedWeb({
    vendoredExtensionsDirectory,
    inputSb3Path: outputPath,
    outputSampleDirectory,
    rawWebConfig: config.web,
  });
  if (web.enabled) {
    const webLockPath = path.join(urashima4Directory, config.webArtifactsLock);
    if (writeLock) await writeFile(webLockPath, `${JSON.stringify(web, null, 2)}\n`);
    else {
      const expected = JSON.parse(await readFile(webLockPath, 'utf8'));
      requireFresh(() =>
        assert.deepEqual(web, expected, 'Urashima DSL 4.0 Web lock differs; run pnpm update:urashima-dsl4.'),
      );
    }
  }
}

console.log(`Built and verified Urashima DSL ${edition === '3' ? '3.2' : '4.0'} in ${path.relative(projectRoot, outputSampleDirectory)}.`);
