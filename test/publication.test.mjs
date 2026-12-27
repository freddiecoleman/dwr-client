import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkText, readPolicy } from '../scripts/check-publication.mjs';

test('publication policy detects synthetic restricted content without echoing it', () => {
  const policy = ['synthetic-canary'];
  for (const text of [
    'SYNTHETIC-CANARY',
    'prefix synthetic-canary suffix',
    'synthetic-\\u0063anary',
  ]) {
    assert.throws(
      () => checkText(text, policy),
      (error) => {
        assert.equal(error.message, 'Publication policy violation');
        assert.equal(error.message.includes(policy[0]), false);
        return true;
      },
    );
  }
  checkText('Generic protocol documentation', policy);
});
test('publication policy rejects malformed or empty configurations without echoing them', () => {
  for (const text of ['', 'synthetic-canary', '{}', '[]', '["x"]', '[1]'])
    assert.throws(() => readPolicy(text), { message: 'Invalid publication policy' });
  assert.deepEqual(readPolicy('["synthetic-canary"]'), ['synthetic-canary']);
});

test('exact tarball scanning inspects file bodies and rejects unexpected packed paths', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { create } = await import('tar');
  const { checkArchive } = await import('../scripts/check-publication.mjs');
  const root = await mkdtemp(join(tmpdir(), 'publication-test-'));
  try {
    await mkdir(join(root, 'package'));
    const archive = join(root, 'artifact.tgz');
    await writeFile(join(root, 'package', 'README.md'), 'Generic documentation');
    await create({ file: archive, cwd: root, gzip: true }, ['package']);
    await checkArchive(archive, ['synthetic-canary']);
    await writeFile(join(root, 'package', 'README.md'), 'synthetic-canary');
    await create({ file: archive, cwd: root, gzip: true }, ['package']);
    await assert.rejects(checkArchive(archive, ['synthetic-canary']));
    await writeFile(join(root, 'package', 'README.md'), 'Generic documentation');
    await writeFile(join(root, 'package', '.env'), 'fixture');
    await create({ file: archive, cwd: root, gzip: true }, ['package']);
    await assert.rejects(checkArchive(archive, ['synthetic-canary']));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
