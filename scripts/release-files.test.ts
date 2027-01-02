import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import {work} from './app-dependency.ts';
import {missingFiles, publishFiles, type RecordedFile} from './release-files.ts';

const tag = 'sb3-20270102-12345678';
const target = 'c'.repeat(40);
const notFound = Object.assign(new Error('failed'), {stderr: 'gh: Not Found (HTTP 404)\n'});

/** Two recorded files on disk; `broken` ones do not match their records. */
async function recorded(context: TestContext, broken: readonly string[] = []) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'release-files-'));
  context.after(() => rm(root, {recursive: true, force: true}));
  const files = await Promise.all(['a.sb3', 'b.sb3'].map(async (name): Promise<RecordedFile> => {
    await writeFile(path.join(root, name), broken.includes(name) ? 'other' : name);
    return {
      path: name, size: name.length, sha256: createHash('sha256').update(name).digest('hex'),
      url: `https://github.com/${work.repository}/releases/download/${tag}/${name}`,
    };
  }));
  return {root, files};
}

const asset = ({path: name, size, sha256}: RecordedFile) => ({name, size, digest: `sha256:${sha256}`});

/** Publish against a pretend GitHub and return the writes that were made. */
async function publish({root, files}: {root: string; files: RecordedFile[]}, view: object | Error, writes: string[] = []) {
  const run = async (_command: string, args: readonly string[]) => {
    if (args[0] === 'api') {
      if (view instanceof Error) throw view;
      return JSON.stringify(view);
    }
    writes.push([...args.slice(1, 3), ...args.filter((arg) => arg.endsWith('.sb3')).map((arg) => path.basename(arg))].join(' '));
    return '';
  };
  await publishFiles(await missingFiles(files, run), {target, run, root});
  return writes;
}

test('Release がなければ、同じ Release のファイルをまとめて公開する', async (context) => {
  assert.deepEqual(await publish(await recorded(context), notFound), [`create ${tag} a.sb3 b.sb3`]);
});

test('足りないファイルだけを足し、公開済みと移転前のファイルには触らない', async (context) => {
  const input = await recorded(context);
  assert.deepEqual(await publish(input, {assets: [asset(input.files[0]!)]}), [`upload ${tag} b.sb3`]);
  assert.deepEqual(await publish(input, {assets: input.files.map(asset)}), []);
  const former = {...input.files[0]!, url: `https://github.com/kubohiroya/turbowarp-kamishibai-samples/releases/download/${tag}/a.sb3`};
  assert.deepEqual(await publish({...input, files: [former]}, notFound), []);
});

test('記録と違うファイル、公開済みの食い違い、GitHub の障害では何も公開しない', async (context) => {
  const writes: string[] = [];
  await assert.rejects(publish(await recorded(context, ['b.sb3']), notFound, writes), /b\.sb3 differs from its record/u);
  const input = await recorded(context);
  await assert.rejects(publish(input, {assets: [{...asset(input.files[0]!), digest: `sha256:${'d'.repeat(64)}`}]}, writes), /published file differs/u);
  await assert.rejects(publish(input, Object.assign(new Error('HTTP 503'), {stderr: 'HTTP 503'}), writes), /503/u);
  assert.deepEqual(writes, []);
});
