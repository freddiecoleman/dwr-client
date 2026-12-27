# Contributing

Use Node 22.13+ and `npm ci`, then `npm run check`. Run `npm run format` before committing.

This is a public, generic DWR library. Keep consuming applications, customer identities, deployment details, private repository names and local workspace paths out of code, documentation, examples, commit messages and release notes. Use synthetic fixtures and reserved example endpoints only. Never commit copied cookies, session IDs, API credentials or live response data.

Use runtime validation at network boundaries. Do not evaluate response code. Protocol changes need focused tests for accepted forms and rejected instructions.

Before publication, run the repository and exact-tarball checks with the private publication policy configured. The release workflow requires that policy; it must not publish if the policy is missing or a check fails. Do not add the private policy itself to this repository.
