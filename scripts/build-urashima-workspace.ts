import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {projectRoot} from './app-dependency.ts';
import {requireFresh} from './artifact-freshness.ts';
import {buildPackagedWeb} from './build-packaged-web.ts';
import {buildUrashima} from './build-urashima.ts';
import {buildUrashimaDsl4} from './build-urashima-dsl4.ts';
import {readDsl4StoryConfig} from './story-config.ts';
import {urashima4Directory} from './urashima-packages.ts';

const [edition, ...options] = process.argv.slice(2);
// --write-lock regenerates the DSL 4.0 SB3s and both of their locks (pnpm update:urashima-dsl4).
const writeLock = options.includes('--write-lock');
assert(
  (edition === '3' || edition === '4') &&
    options.every((option) => option === '--write-lock') &&
    !(writeLock && edition === '3'),
  'Usage: build-urashima-workspace.ts 3 | build-urashima-workspace.ts 4 [--write-lock]',
);
const outputSampleDirectory = path.join(projectRoot, '.tmp/work-packages', `urashima-${edition}`);

if (edition === '3') {
  const {artifactsLock, config, results} = await buildUrashima(outputSampleDirectory);
  const player = results.player!;
  assert(artifactsLock?.web);
  await buildPackagedWeb({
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
