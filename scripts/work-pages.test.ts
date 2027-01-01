import assert from 'node:assert/strict';
import test from 'node:test';

test('only official JS for the selected release can be referenced', async () => {
  const {pinnedRuntime, identifyRuntime} = await import('./release-runtime.ts');
  const {readAppRelease} = await import('./app-dependency.ts');
  const {version} = await readAppRelease();
  for (const profile of ['playback', 'narrative'] as const) {
    const spec = pinnedRuntime(version, profile);
    assert.equal(spec.source.type, 'remote-cacheable');
    assert(spec.source.url.includes('turbowarp-kamishibai-app@' + version + '/'));
    assert.deepEqual(identifyRuntime(version, spec.sha256), spec);
    assert.throws(() => pinnedRuntime('latest', profile));
    assert.throws(() => pinnedRuntime('4.0.999999', profile));
    assert.throws(() => identifyRuntime(version, '0'.repeat(64)));
  }
});
