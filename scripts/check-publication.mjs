import { execFileSync } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { entries } from 'tar';

const normalize = (text) => text.normalize('NFKC').toLowerCase();
export function checkText(text, terms) {
  const normalized = normalize(text);
  const decoded = normalize(
    text.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))),
  );
  if (
    terms.some((term) => normalized.includes(normalize(term)) || decoded.includes(normalize(term)))
  )
    throw new Error('Publication policy violation');
}
export function readPolicy(text) {
  let terms;
  try {
    terms = JSON.parse(text);
  } catch {
    throw new Error('Invalid publication policy');
  }
  if (
    !Array.isArray(terms) ||
    terms.length === 0 ||
    terms.some((term) => typeof term !== 'string' || term.trim().length < 3)
  )
    throw new Error('Invalid publication policy');
  return terms;
}
export async function checkRepository(root, terms) {
  checkText(
    execFileSync('git', ['log', '-1', '--format=%B'], { cwd: root, encoding: 'utf8' }),
    terms,
  );
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  for (const file of files) {
    const path = resolve(root, file);
    if (!(await lstat(path)).isFile()) throw new Error('Unsupported repository entry');
    checkText(file, terms);
    checkText(await readFile(path, 'utf8'), terms);
  }
}
export async function checkArchive(archive, terms) {
  if ((await lstat(archive)).size > 32 * 1024 * 1024)
    throw new Error('Packed publication check failed');
  let count = 0;
  let bytes = 0;
  for await (const entry of entries(await readFile(archive))) {
    if (entry.type === 'Directory') continue;
    const allowed =
      /^package\/(?:dist\/[^\0]+|README\.md|CHANGELOG\.md|package\.json|LICENSE(?:\.md)?)$/;
    bytes += entry.size;
    if (
      entry.type !== 'File' ||
      !allowed.test(entry.path) ||
      entry.path.split('/').includes('..') ||
      ++count > 5000 ||
      bytes > 128 * 1024 * 1024
    )
      throw new Error('Packed publication check failed');
    checkText(entry.path, terms);
    checkText(await entry.text(), terms);
  }
  if (count === 0) throw new Error('Packed publication check failed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const value = (name) => {
      const index = args.indexOf(name);
      return index === -1 ? null : args[index + 1];
    };
    const policyText =
      process.env.PUBLICATION_BLOCKLIST ||
      (process.env.PUBLICATION_POLICY_FILE
        ? await readFile(process.env.PUBLICATION_POLICY_FILE, 'utf8')
        : null);
    if (!policyText && args.includes('--require-policy'))
      throw new Error('Publication policy is required');
    const terms = policyText ? readPolicy(policyText) : [];
    const archive = value('--archive');
    if (archive) await checkArchive(archive, terms);
    else await checkRepository(resolve(value('--root') || '.'), terms);
    console.log('Publication check passed.');
  } catch {
    // Never echo matched content, filenames, policy, or nested exception details.
    console.error('Publication check failed. Inspect privately; no content was emitted.');
    process.exitCode = 1;
  }
}
