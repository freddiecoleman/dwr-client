# DWR plain-call client

Reusable, Node-first TypeScript client for the verified DWR plain-call subset. Local development package: `@local-dwr/client`, version `0.1.0-dev.0`. Requires Node 22.13+; ESM only. Not published.

## Install and check locally

```sh
npm ci
npm run check
npm pack
```

From the parent deliverables directory, `node dev.mjs setup` builds this repository and installs its packed artifact into the independent Tbilisi repository. `node dev.mjs check` checks both repositories and runs the HTTP/CLI integration suite.

## Usage

```ts
import { DwrClient } from '@local-dwr/client';

const client = new DwrClient({
  endpoint: 'https://example.com/application/dwr',
  session: {
    scriptSessionId: 'a-session-issued-by-your-service',
    page: '/application/public.html',
  },
  timeoutMs: 30_000,
});

const result: unknown = await client.call({
  script: 'DocumentManager',
  method: 'search',
  args: [{ query: 'თბილისი', start: 0, limit: 25 }],
}, {
  signal: AbortSignal.timeout(15_000),
  retries: 2, // Only opt in for known read-only/idempotent methods.
});
// Validate result with your application's runtime schema.
```

The package returns `unknown`, not an unchecked generic. Applications own result schemas and method safety. Default retries are zero. The generated fallback script-session identifier is a bootstrap candidate, not a guarantee that every DWR deployment accepts it. Provide `session` or a `sessionProvider(signal)` where the service requires initialization. Session providers should honor cancellation.

## Supported protocol surface

- One method per POST to `/call/plaincall/Script.method.dwr`.
- Nulls, booleans, finite numbers, strings, Dates, dense arrays, and plain objects.
- URI-encoded strings/property names, shared and cyclic request references.
- Inline response objects or declared variables with property/array assignments.
- `new Date(milliseconds)` and shared/cyclic response references.
- DWR 3 `dwr.engine.remote.handleCallback`, exceptions, and script-session updates; corresponding legacy `_remoteHandle*` names are fixture-tested.
- The exact observed anti-script-tag guard and data-only zero-argument IIFE wrappers.
- Strict response batch/call ID correlation.

Not implemented: multi-call batching, reverse Ajax, polling, upload/XML request types, remote function references, custom Java class mappings, arbitrary JS instructions, browser compatibility, or every legacy DWR release. Unknown constructs fail explicitly. Live verification covers the Tbilisi deployment reporting DWR `3.0.0.116.rc1`; this is not a universal compatibility claim.

## Transport and errors

`fetch`, `headers`, `sessionProvider`, and `beforeAttempt(signal)` are injectable. `beforeAttempt` runs for every network attempt, including retries, so consumers can share a rate limiter across clients. Redirects are rejected. Cookies are the caller's responsibility (e.g. `fetch-cookie` with `tough-cookie`).

Ky owns retry mechanics, exponential backoff/jitter and `Retry-After`. Only opted-in calls retry transient network failures and HTTP 408/429/500/502/503/504. Protocol, schema, and remote exceptions do not retry. The operation deadline covers queueing, retries, and response streaming.

Errors: `DwrProtocolError`, `DwrRemoteError` (with structured `detail`), and `DwrTransportError` (optional HTTP `status`). All derive from `DwrError` with stable `code`. Cancellation and deadline errors preserve their abort reasons.

The default response limit is 16 MiB. `parseReply` additionally bounds interpreted nodes/depth; `serializeCall` bounds values/depth. Parsing uses Acorn and a narrow data interpreter. It never evaluates response JS. Do not treat it as a general JavaScript interpreter. Consumers must avoid logging raw remote errors or response objects indiscriminately.

## Dependencies and provenance

- [Acorn](https://github.com/acornjs/acorn): JavaScript syntax parsing.
- [Ky](https://github.com/sindresorhus/ky): HTTP policy and retry implementation.
- TypeScript, Node test runner, tsx, and Biome: development tooling.

The DWR adapter is original TypeScript code implementing observed protocol behavior. References: [official DWR](https://github.com/directwebremoting/dwr) and the public runtime at `https://docs.tbilisi.gov.ge/architect/dwr/engine.js`. No government records, copied session tokens, or upstream runtime are distributed as fixtures; test data is synthetic.

## Development and release

```sh
npm run format
npm run check
```

CI checks Node 22 and 24, builds declarations, and packs the package. Dependency updates are configured. Tests cover serialization, parsing, rejection of unsupported code, session rotation, retries, limits, and cancellation. The package is deliberately `private: true` and `UNLICENSED` while local: select the final scope/license, review the supported matrix, and remove the private flag before any public release. Nothing requires publishing for local use.
