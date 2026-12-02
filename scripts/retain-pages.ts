import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access, cp, mkdir, readFile, readdir} from 'node:fs/promises';
import path from 'node:path';

interface PreviousEdition {
  repository: string;
  ref: string;
  commit: string;
  edition: string;
}

/** Copy previous edition URLs from their exact, verified Pages snapshot. */
export async function retainPreviousPages(root: string, pages: string): Promise<void> {
  const history = JSON.parse(await readFile(path.join(root, 'site/previous-pages.json'), 'utf8')) as PreviousEdition[];
  for (const {repository, ref, commit, edition} of history) {
    assert.match(edition, /^editions\/(?:samples-[a-f0-9]{7}|app-4\.0\.\d+-[a-f0-9]{7})$/u);
    assert.equal(ref, `legacy/pages-${path.basename(edition)}`);
    assert.match(commit, /^[a-f0-9]{40}$/u);
    assert.match(repository, /^https:\/\/github\.com\/kubohiroya\/turbowarp-kamishibai-samples-[a-z-]+\.git$/u);
    const checkout = path.join(root, '.tmp/pages-history', path.basename(edition));
    try {
      await access(checkout);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(path.dirname(checkout), {recursive: true});
      execFileSync('git', ['clone', '--single-branch', '--depth', '1', '--branch',
        ref, repository, checkout], {stdio: 'inherit'});
    }
    const actual = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
    assert.equal(actual, commit, 'Previous Pages checkout differs from its pin.');
    const manifestPath = path.join(checkout, 'snapshot.json');
    const manifest = await readFile(manifestPath);
    assert(manifest.equals(execFileSync('git', ['-C', checkout, 'show', 'HEAD:snapshot.json'])));
    const record = JSON.parse(manifest.toString('utf8')) as {
      edition: string;
      files: Record<string, {size: number; sha256: string}>;
    };
    assert.equal(record.edition, edition);
    const expected = new Set(Object.keys(record.files));
    const source = path.join(checkout, edition);
    for (const entry of await readdir(source, {recursive: true, withFileTypes: true})) {
      if (entry.isDirectory()) continue;
      assert(entry.isFile(), 'An edition snapshot may contain only regular files.');
      const filename = path.join(entry.parentPath, entry.name);
      const relative = path.relative(source, filename).split(path.sep).join('/');
      assert(expected.delete(relative), `Unexpected previous edition file: ${relative}`);
      const bytes = await readFile(filename);
      assert.equal(bytes.length, record.files[relative]!.size, relative);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), record.files[relative]!.sha256, relative);
    }
    assert.equal(expected.size, 0, 'The previous edition has missing files.');
    await cp(source, path.join(pages, edition), {recursive: true, force: false, errorOnExist: true});
  }
}
