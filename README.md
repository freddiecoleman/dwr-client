# DWR client

TypeScript client for the DWR plain-call protocol used by the [removed] [removed]. Package: `@freddiecoleman/dwr-client`. Requires Node 22.13+; ESM only.

## Usage

```ts
import { createDwrClient, callPolicy } from '@freddiecoleman/dwr-client';

const client = createDwrClient({
  endpoint: 'https://example.com/application/dwr',
  session: { kind: 'generated', page: '/application/public.html' },
});

const result = await client.call({
  script: 'DocumentManager',
  method: 'search',
  args: [{ query: '[removed]', start: 0, limit: 25 }],
}, callPolicy({ kind: 'read-only', retries: 2 }));
```

Use `createDwrClient` to construct a client and `client.call` to invoke a method. Results are `unknown`; validate them with your application's schema. Calls do not retry unless you explicitly select a read-only policy.

## Configuration

Configuration is validated with Zod and resolved into readonly settings. Unknown keys and invalid values fail immediately.

- `endpoint`: DWR servlet root.
- `session`: generated session, fixed initial session, or an asynchronous provider. The server can update the session; calls on one client run sequentially to preserve those updates.
- `http`: headers and operation timeout (30 seconds by default).
- `limits`: request/response sizes and parser limits (16 MiB per request/response by default).

The optional second argument to `createDwrClient` supplies runtime dependencies: `fetch`, `beforeAttempt(signal)` for request pacing, and `observeResponse` for diagnostics. `beforeAttempt` runs on retries too. Cookie handling belongs to the application; [removed] uses `fetch-cookie` and `tough-cookie`.

Pass cancellation through `callPolicy({ kind: 'once', signal })` or a read-only policy. The deadline covers queueing, session initialization, hooks, retries and response streaming. Redirects are rejected.

Errors have stable codes: `DwrConfigurationError`, `DwrProtocolError`, `DwrRemoteError` and `DwrTransportError`. Cancellation preserves its abort reason. Remote exceptions do not retry.

## Protocol scope

The implementation is driven by the [removed] integration, verified against its DWR `3.0.0.116.rc1` deployment:

- One method per plain-call POST.
- Strings, numbers, booleans, nulls, dates, arrays and plain objects, including shared references.
- Inline response data and variable/property assignments.
- `dwr.engine.remote` callbacks, exceptions and session updates.
- The observed anti-script-tag guard and strict batch/call correlation.

Acorn parses response syntax; a bounded data decoder reads supported forms without executing JavaScript. Zod validates configuration and envelopes. Ky handles HTTP retries and p-queue serializes calls. Unsupported instructions fail explicitly. No legacy DWR compatibility layer is maintained.

## Development

```sh
npm ci
npm run check
npm pack
```

Tests use synthetic data. In the shared workspace, `node [removed] check` rebuilds the bundled dependency and runs both packages' checks, including the [removed] HTTP/CLI integration test.

## Publishing

Install the published package with `npm install @freddiecoleman/dwr-client`. A push to `main` always runs CI. When publishing is enabled, an unpublished package version is released automatically; bump the version only when the current version already exists on npm. See [RELEASING.md](./RELEASING.md) for npm setup and release commands. Pushes to `main` validate on Node 22/24; enabled publishing uses the version in `package.json` and skips versions already on npm. Manual workflow runs default to a dry run.

The package currently retains `UNLICENSED`.
