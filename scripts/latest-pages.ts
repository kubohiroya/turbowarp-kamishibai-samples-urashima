import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

type JsonRecord = Record<string, unknown>;
type Artifact = {path: string; sha256: string; size: number};

const appRepository = 'https://github.com/kubohiroya/turbowarp-kamishibai-app';
const appPackage = '@kubohiroya/turbowarp-kamishibai-app';

function record(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord : undefined;
}

function artifact(value: unknown): Artifact | undefined {
  const entry = record(value);
  return typeof entry?.path === 'string' && typeof entry.sha256 === 'string' &&
    typeof entry.size === 'number' && !entry.path.split('/').includes('..')
    ? {path: entry.path, sha256: entry.sha256, size: entry.size} : undefined;
}

async function json(file: string): Promise<JsonRecord | undefined> {
  try {
    return record(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function assertArtifact(directory: string, expected: Artifact): Promise<void> {
  const bytes = await readFile(path.join(directory, expected.path));
  assert.equal(bytes.length, expected.size, `latest/${expected.path} size differs from its lock.`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256,
    `latest/${expected.path} differs from its lock.`);
}

function runtimeVersion(runtime: unknown, builder?: unknown): string | undefined {
  const runtimeEntry = record(runtime);
  const builderEntry = record(builder);
  const version = runtimeEntry?.repository === appRepository ? runtimeEntry.version
    : runtime === undefined && builderEntry?.package === appPackage ? builderEntry.version : undefined;
  return typeof version === 'string' ? version : undefined;
}

/**
 * Check a project in latest/ the way the TurboWarp Plus dashboard reads it:
 * the generation record beside the SB3 names the App version and the hashes
 * of the SB3 and its packaged Web player.
 */
export async function assertLatestProject(latest: string, project: string): Promise<{sb3: string; web: string}> {
  assert.match(project, /^[a-z0-9][a-z0-9.-]*\.sb3$/u);
  const dsl4 = project.endsWith('-4.0.sb3');
  const lock = await json(path.join(latest, dsl4 ? 'dsl4-artifacts.lock.json' : 'artifacts.lock.json'));
  const manifest = lock ? undefined : await json(path.join(latest, 'playback-manifest.json'));
  const generation = lock ?? manifest;
  assert(generation, `latest/ has no generation record for ${project}.`);
  const legacyPlayer = record(record(lock?.profiles)?.player);
  const legacySb3 = record(legacyPlayer?.sb3);
  const sb3 = [manifest?.playback, lock?.output, ...Object.values(record(lock?.outputs) ?? {}),
    legacySb3 && {...legacySb3, path: `${legacyPlayer?.outputName}.sb3`}]
    .map(artifact).find(entry => entry?.path === project);
  assert(sb3, `The generation record in latest/ does not list ${project}.`);
  const version = runtimeVersion(generation.runtime, lock?.builder);
  assert(version, `The generation record in latest/ does not name the App version of ${project}.`);
  const delivery = record(record(generation.deliveries)?.[project]);
  if (generation.deliveries !== undefined) {
    const delivered = artifact(delivery);
    assert(delivered && delivered.path === project && delivery?.inputSha256 === sb3.sha256);
    await assertArtifact(latest, delivered);
  } else {
    await assertArtifact(latest, sb3);
  }

  const bundledWeb = record(generation.web);
  const web = bundledWeb ?? (lock && dsl4 ? await json(path.join(latest, 'dsl4-web-artifacts.lock.json')) : undefined);
  const webArtifact = artifact(web?.output ?? web);
  assert(webArtifact && webArtifact.path.endsWith('/index.html'), `latest/ has no Web player record for ${project}.`);
  const webInput = artifact(web?.input);
  assert(webInput === undefined ||
    (webInput.path === sb3.path && webInput.sha256 === sb3.sha256 && webInput.size === sb3.size),
  `The Web player in latest/ was not built from ${project}.`);
  await assertArtifact(latest, webArtifact);
  return {sb3: version, web: runtimeVersion(web?.runtime) ?? version};
}

function redirect(label: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=../">
  <link rel="canonical" href="../">
  <title>${label}</title>
  <script>location.replace('../' + location.hash);</script>
</head>
<body><p><a href="../">${label}</a></p></body>
</html>
`;
}

/**
 * Publish latest/ as a copy of the current edition's story directory, so the
 * SB3, the generation records and the files they name keep their relative
 * paths under a URL that does not change between editions.
 */
export async function publishLatestPages(
  pages: string,
  current: string,
  projects: readonly string[],
  label: string,
  galleryPath: string,
): Promise<string> {
  assert(!path.isAbsolute(current) && !current.split('/').includes('..'));
  assert((await stat(path.join(pages, 'index.html'))).isFile(), 'Missing work detail page.');
  assert.match(galleryPath, /^media\/card-scenes-[a-f0-9]{16}\/$/u);
  const latest = path.join(pages, 'latest');
  await rm(latest, {recursive: true, force: true});
  await cp(path.join(pages, current), latest, {recursive: true});
  await cp(path.join(pages, galleryPath), path.join(latest, 'gallery'), {recursive: true});
  await writeFile(path.join(latest, 'index.html'), redirect(label));
  for (const project of projects) await assertLatestProject(latest, project);
  return latest;
}
