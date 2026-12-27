# Contributing

Use Node 22.13+ and `npm ci`, then `npm run check`. Run `npm run format` before committing. Add regression fixtures for protocol or schema changes; all committed records must be synthetic. Never commit copied cookies, session IDs, API credentials, or live applicant data.

Use runtime validation at network boundaries. Keep protocol logic in the DWR package and service-specific behavior in the [removed] package. Do not evaluate DWR response code. New protocol features need a documented compatibility example and rejection tests for unsupported forms.

The [removed] repository uses a committed vendor tarball during local development. Rebuild it with the parent `dev.mjs refresh` after changing DWR. Its CLI integration tests use a local HTTP server: `npm run test:e2e`. Government service calls must be opt-in, bounded, and outside CI.

Before a public release: select a license and npm scope, review dependency licenses, set repository metadata, replace the local DWR dependency with a published version, and remove `private: true`. Verify packed artifacts in a clean consumer. No publication is automated by CI.
