# Releasing

Package: `@freddiecoleman/dwr-client`. Releases use the version in `package.json`.

## Normal release

1. Update code or documentation and CHANGELOG.md.
2. Run `npm version patch --no-git-tag-version` (or minor/major as appropriate).
3. Run `npm run check` and the publication checks.
4. Commit package.json and package-lock.json with the change and merge to main.

A push to main always runs CI. With `NPM_PUBLISH_ENABLED=true`, the workflow publishes versions that do not already exist on npm. Existing versions skip. Stable versions use `latest`; prereleases use `next`. Registry errors stop publication. Publishing runs are serialized.

Manual workflow runs default to a dry run. To inspect the version decision locally, run `npm run release:plan`. The workflow tests and scans the exact tarball before publishing it.

## Publication boundary

All public files and packed contents must be generic. The repository secret `PUBLICATION_BLOCKLIST` contains a JSON array of restricted terms managed privately. It is supplied only to the publication scanner; never print it or copy it into the repository. A missing policy blocks publication. Checks report failure without echoing restricted content.

The release process scans source, documentation, metadata and the final tarball, including source maps. Run the same check locally with `PUBLICATION_POLICY_FILE` pointing to the private policy file:

```sh
npm run check:publication -- --require-policy
npm pack --pack-destination /tmp
npm run check:publication -- --require-policy --archive /tmp/freddiecoleman-dwr-client-VERSION.tgz
```

## npm configuration

Trusted publisher settings: GitHub owner `freddiecoleman`, repository `dwr-client`, workflow `publish.yml`, environment `npm`, with direct `npm publish` allowed. Publishing uses GitHub-hosted runners and OIDC; no npm authentication token is stored in GitHub. The npm environment permits main only.

Repository variable `NPM_PUBLISH_ENABLED` controls publication; set it to false to pause releases while keeping CI active. The publication-policy secret is separate from npm authentication and is already configured.

If npm accepts a release, do not attempt to replace that version. Make a new patch release. If publication fails before acceptance, fix the cause and rerun the workflow with dry_run disabled. A dry run never publishes.

The package is licensed under MIT; include LICENSE in every release.
