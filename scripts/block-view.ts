/**
 * One story SB3, shown as script blocks.
 *
 * The YAML documents beside the story are the only source. build-dsl4 embeds them unchanged, and the
 * App's own project conversion (the one behind the Plus Editor's document dialog) records the block
 * view of every document. YAML and blocks are therefore two displays of the same documents, and
 * reading the blocks back must return the original bytes.
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

import type {ScratchProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project';

const runtimeId = 'kubohiroyakamishibai4';
const runtimePrefix = 'kubohiroyakamishibai4_kubohiroyakamishibairuntime4__';
const zipTime = new Date(1980, 0, 1);

type Documents = {entryPath: string; files: Record<string, {source: string}>};
interface Component {
  sourceDocuments?: Documents;
  editorViews?: {views: Record<string, {activeKind: string}>};
}

function componentOf(project: ScratchProject): Component {
  const component = project.extensionStorage?.kubohiroyakamishibai4?.components
    ?.kubohiroyakamishibairuntime4;
  assert(component, 'The story SB3 must carry its runtime component.');
  return component as unknown as Component;
}

function documentsOf(project: ScratchProject): Documents {
  const {sourceDocuments} = componentOf(project);
  assert(sourceDocuments, 'The story SB3 must embed its named source documents.');
  return sourceDocuments;
}

function readProject(archive: Record<string, Uint8Array>): ScratchProject {
  return JSON.parse(strFromU8(archive['project.json']!)) as ScratchProject;
}

async function loadApp(appRoot: string) {
  const load = (file: string) => import(pathToFileURL(path.join(appRoot, 'dist', file)).href);
  const [views, provider, graph, identity, migration, frontend, runtime, schema] = await Promise.all([
    load('dsl4/embedded-yaml-graph-views.js'),
    load('dsl4/embedded-yaml-graph-provider.js'),
    load('dsl4/embedded-yaml-source-graph.js'),
    load('dsl4/embedded-yaml-identity.js'),
    load('dsl4/embedded-yaml-migration.js'),
    load('builder/dsl4-source-frontend.js'),
    load('builder/dsl4-playback-runtime-source.js'),
    readFile(path.join(appRoot, 'schema/dsl-4.schema.json'), 'utf8').then(JSON.parse),
  ]);
  return {
    ...views, ...provider, ...graph, ...identity, ...migration, ...runtime,
    frontend: frontend.createDsl4ProductionSourceFrontend(schema, {narrativeControlEnabled: true}),
  };
}

/** Show every document as script blocks and carry the App's authoring runtime. */
export async function showStoryAsBlocks(input: Uint8Array, appRoot: string): Promise<Buffer> {
  const app = await loadApp(appRoot);
  const archive = unzipSync(input);
  const original = readProject(archive);
  const documents = documentsOf(original);
  const {project} = await app.buildKamishibaiGraphProjectViewCandidate(
    {
      project: original,
      source: documents.files[documents.entryPath]!.source,
      reference: {
        providerId: app.kamishibaiEmbeddedYamlProviderId,
        documentId: app.sourceGraphDocumentId(documents, documents.entryPath),
      },
      request: {kind: app.kamishibaiProjectSchemaRepresentation, direction: 'from-source'},
    },
    {
      frontend: app.frontend,
      replaceSource: (
        candidate: ScratchProject, id: string, source: string, related?: Record<string, string>,
      ) => app.replaceGraphDocumentSource(candidate, id, source, app.frontend, false, related),
    },
  ) as {project: ScratchProject};
  // The playback runtime that build-dsl4 installs has no block forms, previews or editing schema.
  const runtime = await app.readDsl4NarrativeRuntimeExtensionSource('authoring') as string;
  assert(runtime.includes(`// ID: ${runtimeId}\n`), 'The App must supply the bundled authoring runtime.');
  assert(project.extensionURLs?.[runtimeId], 'The story SB3 must declare its runtime.');
  project.extensionURLs[runtimeId] =
    `data:text/javascript;base64,${Buffer.from(runtime, 'utf8').toString('base64')}`;
  archive['project.json'] = strToU8(JSON.stringify(project));
  return Buffer.from(zipSync(archive, {level: 6, mtime: zipTime}));
}

/**
 * Prove that both displays hold the same story: every document is shown as blocks, the embedded YAML
 * is the file in `storyDirectory`, and reading the blocks back returns that file byte for byte.
 */
export async function assertStoryRoundTrip(
  input: Uint8Array,
  storyDirectory: string,
  appRoot: string,
): Promise<string[]> {
  const app = await loadApp(appRoot);
  const project = readProject(unzipSync(input));
  const {entryPath, files} = documentsOf(project);
  const filenames = Object.keys(files).sort();
  const views = Object.values(componentOf(project).editorViews?.views ?? {});
  assert.equal(views.length, filenames.length, 'Every document must have a recorded display.');
  assert(views.every(({activeKind}) => activeKind === 'schema-blocks'), 'Every document must be shown as blocks.');
  const restored = await app.extractEmbeddedYamlDocumentSources(project, app.frontend) as {
    entryPath: string; sources: Record<string, string>;
  };
  assert.equal(restored.entryPath, entryPath);
  assert.deepEqual(Object.keys(restored.sources).sort(), filenames);
  for (const filename of filenames) {
    const source = await readFile(path.join(storyDirectory, filename), 'utf8');
    assert(files[filename]!.source === source, `${filename}: the embedded YAML differs from the story file.`);
    assert(restored.sources[filename] === source, `${filename}: the blocks do not read back as the story file.`);
  }
  return filenames;
}

/** Check the editable document shape without reimplementing the App's migration or DSL parser. */
export function assertEmbeddedYamlBlockSource(project: ScratchProject): void {
  const stage = project.targets.find((target) => target.isStage);
  assert(stage, "The migrated block source must keep its Stage.");
  const roots = Object.values(stage.blocks).filter(
    ({ opcode }) => opcode === `${runtimePrefix}embeddedYamlRoot`,
  );
  assert.equal(
    roots.length,
    1,
    "The migrated story must have one explicit embedded YAML root.",
  );
  assert.equal(
    project.targets
      .flatMap((target) => Object.values(target.blocks))
      .filter(({ opcode }) => opcode === `${runtimePrefix}embeddedYamlRoot`)
      .length,
    1,
    "The only root must belong to the Stage.",
  );
  const root = roots[0]!;
  assert.equal(root.parent, null);
  assert.equal(root.next, null);
  assert.equal(root.topLevel, true);
  assert.deepEqual(root.inputs ?? {}, {});
  assert.deepEqual(root.fields?.VERSION, ["4.0", null]);
  const reference = root.fields?.DOCUMENT?.[0];
  assert(typeof reference === "string" && reference.length > 0);
  const documents = Object.values(stage.blocks).filter(
    ({ opcode, fields }) =>
      opcode === `${runtimePrefix}embeddedYaml` &&
      fields?.DOCUMENT?.[0] === reference,
  );
  assert.equal(
    documents.length,
    1,
    "The root must refer to one named document containing the script.",
  );
  assert.equal(documents[0]!.parent, null);
  assert.equal(documents[0]!.topLevel, true);
  assert(
    typeof documents[0]!.next === "string",
    "The migrated script must keep its editable block body.",
  );
  for (const target of project.targets) {
    for (const block of Object.values(target.blocks)) {
      assert(
        !/_(?:kamishibai|kamishibaiConfig|includeBlocks)$/u.test(block.opcode),
        "New sample artifacts must not contain retired script or configuration hats.",
      );
    }
  }
}
