import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRegistry, releasePlan } from '../scripts/release-plan.mjs';

const pkg = {
  name: '@freddiecoleman/dwr-client',
  version: '0.2.0',
  publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
};
test('release planning publishes new versions and skips immutable existing versions', () => {
  assert.deepEqual(releasePlan(pkg, null), { publish: true, version: '0.2.0', tag: 'latest' });
  assert.equal(
    releasePlan(pkg, { versions: { '0.2.0': {} }, 'dist-tags': { latest: '0.2.0' } }).publish,
    false,
  );
});
test('release planning separates prereleases and rejects backwards tags or invalid metadata', () => {
  assert.equal(releasePlan({ ...pkg, version: '0.3.0-beta.1' }, null).tag, 'next');
  for (const invalid of [
    { ...pkg, private: true },
    { ...pkg, version: 'bad' },
    { ...pkg, name: 'wrong' },
  ])
    assert.throws(() => releasePlan(invalid, null));
  assert.throws(() => releasePlan(pkg, { versions: {}, 'dist-tags': { latest: '0.3.0' } }));
  assert.throws(() =>
    releasePlan(
      { ...pkg, version: '0.3.0-beta.1' },
      { versions: {}, 'dist-tags': { next: '0.3.0-beta.2' } },
    ),
  );
  assert.throws(() => releasePlan(pkg, {}));
});
test('only a registry 404 means unpublished; errors and outages stop release', async () => {
  assert.equal(await readRegistry(pkg.name, async () => new Response('', { status: 404 })), null);
  for (const status of [401, 403, 429, 500, 503])
    await assert.rejects(readRegistry(pkg.name, async () => new Response('', { status })));
  await assert.rejects(
    readRegistry(pkg.name, async () => {
      throw new Error('offline');
    }),
  );
});
