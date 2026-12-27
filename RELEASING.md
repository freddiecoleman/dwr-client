# npm releases

Package: **`@freddiecoleman/dwr-client`**. Repository: **`freddiecoleman/dwr-client`**. Initial release prepared: **`0.2.0`**.

## Release policy

To trigger CI, push a change to `main`; a README change is sufficient. A version bump is only needed to publish again after the current version already exists on npm. If the version has never been published, the workflow attempts that version as-is.

`package.json` is the version source of truth. Pushes/merges to `main` run the Node 22/24 validation matrix. When repository variable `NPM_PUBLISH_ENABLED` equals `true`, `publish.yml` builds and tests again on Node 24, packs the tested files, and publishes that exact tarball. Workflow dispatch on `main` defaults to a dry run; uncheck `dry_run` for a real retry after configuration or registry outages. Dry runs can execute while the publication variable is disabled and never publish.

Already-published versions are skipped. A registry outage or authentication error fails the lookup rather than being mistaken for a missing version. Stable versions use `latest`; prereleases use `next`. Version checks reject moving either tag backwards. Publishing runs are serialized and are not canceled midway. Actions are pinned to reviewed commit IDs and Dependabot tracks updates. Only the publication job gets OIDC permission; it does not have repository-write permission.

There is no automatic version guessing from commits, release bot, personal GitHub token, or extra release PR. Bump the package and lockfile explicitly in the PR that is intended to release. Other main pushes still run validation but do not republish. This workflow does not create Git tags or GitHub Releases; npm versions and provenance identify releases.

## One-time npm setup

GitHub authentication was verified, but this machine's npm login returned HTTP 401. The npm account must own the `freddiecoleman` scope (GitHub and npm usernames are separate). If your npm account uses another scope, change package metadata, release-plan validation, and [removed] imports/dependency together before first publication.

The existing license is **UNLICENSED**. Making the repository public does not choose a reuse license. If you want other people to have an open-source license, choose one and add its LICENSE file/package metadata before publishing.

1. From a clean checkout of this repository on `main`, sign in to the npm account that owns the scope, then make the first publication:

   ```sh
   npm login
   npm whoami
   npm ci
   npm run check
   npm publish --dry-run --access public
   npm publish --access public
   ```

   Complete npm's authentication/2FA prompts yourself. Never put a password or OTP in GitHub secrets. The first local publish creates `0.2.0`; it does not claim GitHub Actions provenance.

2. In the package's npm settings, add a **GitHub Actions trusted publisher** with these exact values:

   | Field | Value |
   | --- | --- |
   | Organization or user | `freddiecoleman` |
   | Repository | `dwr-client` |
   | Workflow filename | `publish.yml` |
   | Environment | `npm` |
   | Allowed action | Enable direct `npm publish` |

   The workflow uses GitHub-hosted runners and OIDC. **No `NPM_TOKEN`, `NODE_AUTH_TOKEN`, or other GitHub secret is needed.** The `npm` environment is already configured for `main` only. npm's current guidance requires a new trusted-publisher configuration to make its first successful publication within two days; an existing-version skip does not validate it. [Official npm trusted-publishing setup](https://docs.npmjs.com/trusted-publishers/)

3. Enable the prepared repository variable:

   ```sh
   gh variable set NPM_PUBLISH_ENABLED --body true --repo freddiecoleman/dwr-client
   ```

4. Validate OIDC with a new version soon after setting up trust. For example, use `0.2.1` for a follow-up documentation/configuration patch:

   ```sh
   npm version patch --no-git-tag-version
   # Update CHANGELOG.md, commit package.json and package-lock.json with the change,
   # then push/merge to main. The workflow publishes the new version.
   gh run list --repo freddiecoleman/dwr-client --workflow publish.yml
   ```

   Do not just rerun `0.2.0`: correctly skipping that version does not test publication. After a successful OIDC release, npm's publishing-access settings can disallow token-based publication. [npm guidance](https://docs.npmjs.com/trusted-publishers/)

## Subsequent releases and recovery

Use `npm version patch --no-git-tag-version`, `minor`, or `major` according to the change. For a prerelease, use an explicit version such as `npm version 0.3.0-beta.0 --no-git-tag-version`. Update the changelog and merge both manifest and lockfile.

If publication fails before npm accepts the version, fix the cause and rerun **Publish npm** on `main`. If npm already accepted it, the rerun skips it. Never replace an existing version: fix code in a new version. To pause publication while retaining validation, set `NPM_PUBLISH_ENABLED=false`.

To exercise the full release job on GitHub without publishing, run `gh workflow run publish.yml --ref main -f dry_run=true --repo freddiecoleman/dwr-client`.

To inspect the decision without publishing, run `npm run release:plan`. To inspect package contents, run `npm pack --dry-run`. Only `dist`, README, CHANGELOG and package metadata are packed; source maps contain the library's source. Release scripts and tests remain in GitHub.
