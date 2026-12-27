import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import semver from 'semver';

/** Decide whether a checked-out package version needs publishing. Registry failures must not mean absent. */
export function releasePlan(pkg, registry) {
  if (pkg.private || pkg.name !== '@freddiecoleman/dwr-client' || !semver.valid(pkg.version))
    throw new Error('Expected the public @freddiecoleman/dwr-client package and a valid version');
  if (
    pkg.publishConfig?.registry !== 'https://registry.npmjs.org/' ||
    pkg.publishConfig.access !== 'public'
  )
    throw new Error('Unexpected publish destination');
  const tag = semver.prerelease(pkg.version) ? 'next' : 'latest';
  if (registry !== null && (!registry.versions || !registry['dist-tags']))
    throw new Error('Malformed registry metadata');
  if (registry?.versions[pkg.version]) return { publish: false, version: pkg.version, tag };
  const current = registry?.['dist-tags'][tag];
  if (current && (!semver.valid(current) || semver.lte(pkg.version, current)))
    throw new Error(`Version ${pkg.version} would move ${tag} backwards from ${current}`);
  const latest = registry?.['dist-tags'].latest;
  if (latest && (!semver.valid(latest) || semver.lt(pkg.version, latest)))
    throw new Error(`Version ${pkg.version} is older than latest ${latest}`);
  return { publish: true, version: pkg.version, tag };
}

export async function readRegistry(name, request = fetch) {
  const response = await request(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
    signal: AbortSignal.timeout(30_000),
    headers: { accept: 'application/json' },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Registry lookup failed: HTTP ${response.status}`);
  return response.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const plan = releasePlan(pkg, await readRegistry(pkg.name));
  console.log(JSON.stringify(plan));
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      Object.entries(plan)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(''),
    );
}
