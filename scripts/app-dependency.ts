import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

import * as shared from '@kubohiroya/turbowarp-kamishibai-work-tools/app-dependency';
import {readWorkRepository} from '@kubohiroya/turbowarp-kamishibai-work-tools/work-repository';

export {appBaseRelativePath, appRuntimeIdentity} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-dependency';

/** This repository. The shared tools take it as an argument. */
export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
/** This work's checkout and the GitHub repository that holds its released files. */
export const work = await readWorkRepository(projectRoot);
/** Pinned copies of the extensions.turbowarp.org extensions the Web player embeds. */
export const vendoredExtensionsDirectory = path.join(projectRoot, 'resources/turbowarp-extensions');

export const readAppRelease = (root = projectRoot) => shared.readAppRelease(root);
export const appBasePath = (version: string, root = projectRoot) => shared.appBasePath(version, root);

/** The steps on the SB3 that depend on how the App stores a story, from the pinned App checkout. */
export const loadWorkSb3 = (appRoot: string) =>
  import(pathToFileURL(path.join(appRoot, 'dist/work-sb3/index.js')).href);
