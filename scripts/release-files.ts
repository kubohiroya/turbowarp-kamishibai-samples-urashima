/**
 * Publish the recorded SB3 files as GitHub Releases, without anyone uploading a file.
 *
 * sb3-assets.json records the size, SHA-256 and Release URL of every SB3. GitHub Actions makes the
 * files that are not published yet again, from this repository's sources and the pinned App. Only
 * files that match their records are uploaded, and a published file is never replaced. The ZIPs of
 * retired editions have the same steps in `kamishibai-work-tools previous-pages check|release`.
 *
 * - `record`: record new local SB3 files and retired editions under the Releases to be created.
 * - `prepare`: fetch the published SB3 files, build the others and compare them with their records.
 *   In GitHub Actions it also writes the output `sb3` (whether a Release must be created).
 * - `publish`: create the missing Releases from the prepared files (GitHub Actions, on main).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {appendFile, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {recordPreviousEditions} from '@kubohiroya/turbowarp-kamishibai-work-tools/release-previous-pages';
import {fetchSb3Assets, readSb3Manifest, recordSb3Assets} from '@kubohiroya/turbowarp-kamishibai-work-tools/sb3-assets';
import {commandRunner, type RunCommand} from '@kubohiroya/turbowarp-kamishibai-work-tools/work-repository';
import {appBaseRelativePath, projectRoot, readAppRelease, work} from './app-dependency.ts';
import {buildUrashimaDsl4} from './build-urashima-dsl4.ts';

export interface RecordedFile {path: string; size: number; sha256: string; url: string}
interface Release {assets: {name: string; size: number; digest?: string | null}[]}
export interface MissingRelease {tag: string; exists: boolean; files: RecordedFile[]}

/** The tag and file name in a recorded Release URL of this repository, or undefined for another one. */
function releaseOf(url: string): {tag: string; name: string} | undefined {
  const prefix = `https://github.com/${work.repository}/releases/download/`;
  if (!url.startsWith(prefix)) return undefined;
  const [tag, name, ...rest] = url.slice(prefix.length).split('/');
  assert(tag && name && rest.length === 0, `${url} is not a Release file.`);
  return {tag, name};
}

async function readRelease(tag: string, run: RunCommand): Promise<Release | undefined> {
  try {
    return JSON.parse(await run('gh', ['api', `repos/${work.repository}/releases/tags/${tag}`])) as Release;
  } catch (error) {
    // Any other failure must stop the job: it does not mean that the Release is missing.
    if (/HTTP 404/u.test((error as {stderr?: string}).stderr ?? '')) return undefined;
    throw error;
  }
}

/** The recorded files that are not published, by Release. A published file must match its record. */
export async function missingFiles(files: readonly RecordedFile[], run: RunCommand): Promise<MissingRelease[]> {
  const missing: MissingRelease[] = [];
  const own = files.filter(({url}) => releaseOf(url));
  for (const [tag, recorded] of Map.groupBy(own, ({url}) => releaseOf(url)!.tag)) {
    const release = await readRelease(tag, run);
    const absent = recorded.filter((file) => {
      const {name} = releaseOf(file.url)!;
      const asset = release?.assets.find((candidate) => candidate.name === name);
      if (!asset) return true;
      assert.equal(asset.size, file.size, `${tag}/${name}: the published size differs from its record.`);
      if (asset.digest) {
        assert.equal(asset.digest, `sha256:${file.sha256}`, `${tag}/${name}: the published file differs from its record.`);
      }
      return false;
    });
    if (absent.length > 0) missing.push({tag, exists: release !== undefined, files: absent});
  }
  return missing;
}

/** Where the local file is, once it is known to match its record. */
async function verified(file: RecordedFile, root: string): Promise<string> {
  const filename = path.join(root, file.path);
  assert.equal(path.basename(filename), releaseOf(file.url)?.name);
  const bytes = await readFile(filename);
  assert.deepEqual(
    {size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')},
    {size: file.size, sha256: file.sha256},
    `${file.path} differs from its record.`,
  );
  return filename;
}

/** Verify every missing file of a Release before writing anything to that Release. */
export async function publishFiles(missing: readonly MissingRelease[], {target, run, root = projectRoot}: {
  /** The commit a new tag points at. */
  target: string;
  run: RunCommand;
  root?: string;
}): Promise<void> {
  assert.match(target, /^[a-f0-9]{40}$/u);
  for (const {tag, exists, files} of missing) {
    const filenames: string[] = [];
    for (const file of files) filenames.push(await verified(file, root));
    if (exists) {
      await run('gh', ['release', 'upload', tag, ...filenames, '--repo', work.repository]);
      continue;
    }
    const notes = [
      '記録したサイズと SHA-256 に一致することを確かめて、GitHub Actions が公開したファイルです。',
      '',
      ...files.map((file) => `- ${file.path}（${file.size} bytes、SHA-256 ${file.sha256}）`),
    ].join('\n');
    // gh publishes the Release only after every file is uploaded.
    await run('gh', ['release', 'create', tag, ...filenames, '--repo', work.repository, '--target', target,
      '--title', tag, '--latest=false', '--notes', notes]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  assert(rest.length === 0, `Unknown option: ${rest.join(' ')}`);
  const run = commandRunner(projectRoot);
  const names = (files: readonly {path: string}[]) => files.map((file) => file.path).join('\n  ') || 'none';
  if (command === 'record') {
    const date = new Date();
    console.log(`SB3:\n  ${names((await recordSb3Assets({work, date}))?.files ?? [])}`);
    console.log(`Retired editions:\n  ${(await recordPreviousEditions(work, date)).join('\n  ') || 'none'}`);
  } else if (command === 'prepare' || command === 'publish') {
    const {files} = await readSb3Manifest(work);
    const missing = await missingFiles(files, run);
    const absent = missing.flatMap((release) => release.files);
    if (command === 'prepare') {
      const published = files.filter((file) => !absent.includes(file)).map((file) => file.path);
      await fetchSb3Assets({work, paths: [...published, appBaseRelativePath((await readAppRelease()).version)]});
      if (absent.length > 0) {
        // The DSL 4.0 SB3 is the only one built here. The build fails unless it matches its lock.
        const {outputPath, artifactLock} = await buildUrashimaDsl4({
          publishedOutputPath: path.join(projectRoot, 'stories/urashima/urashima-4.0.sb3'),
          verifyCommittedOutput: false,
        });
        console.log(`Built ${path.relative(projectRoot, outputPath)} (sha256 ${artifactLock.output.sha256}).`);
      }
      for (const file of absent) await verified(file, projectRoot);
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `sb3=${absent.length > 0}\n`);
      console.log(`Not published yet, and matching their records:\n  ${names(absent)}`);
    } else {
      await publishFiles(missing, {target: (await run('git', ['rev-parse', 'HEAD'])).trim(), run});
      console.log(`Published:\n  ${names(absent)}`);
    }
  } else {
    throw new Error(`Unknown command: ${command} (record, prepare, publish)`);
  }
}
