# DWR plain-call client

Reusable, Node-first TypeScript client for the verified DWR plain-call subset. Package: `@freddiecoleman/dwr-client`, version `0.2.0`. Requires Node 22.13+; ESM only. The initial npm publication is prepared; see [RELEASING.md](./RELEASING.md).

## Install and check locally

```sh
npm ci
npm run check
npm pack
```

From the parent deliverables directory, `node dev.mjs setup` builds this repository and installs its packed artifact into the independent Tbilisi repository. `node dev.mjs check` checks both repositories and runs the HTTP/CLI integration suite.

## Usage

```ts
import { createDwrClient, callPolicy } from '@freddiecoleman/dwr-client';

const client = createDwrClient({
  endpoint: 'https://example.com/application/dwr',
  session: { kind: 'fixed', initial: {
    scriptSessionId: 'a-session-issued-by-your-service',
    page: '/application/public.html',
  } },
  http: { timeoutMs: 30_000 },
});
const result: unknown = await client.call({
  script: 'DocumentManager', method: 'search',
  args: [{ query: 'თბილისი', start: 0, limit: 25 }],
}, callPolicy({
  kind: 'read-only', retries: 2,
  signal: AbortSignal.timeout(15_000),
}));
// Validate result with your application's runtime schema.
```

The package returns `unknown`, not an unchecked generic. Calls default to no retries. Explicit `read-only` policies opt into retries; applications own method safety.

### Resolved configuration and explicit states

Zod schemas define both convenient input types and fully populated, readonly output types. Optional input properties express defaults at the construction boundary; internal configuration has no optional settings. `defineClientConfig`, `defineRuntime`, `defineSession`, `defineLimits`, and `callPolicy` validate inputs, reject unknown properties, and resolve defaults. `new DwrClient(config, runtime)` accepts resolved configurations; `createDwrClient(input, runtimeInput)` is the convenience factory.

Session modes are mutually exclusive: `{ kind: 'generated', page }`, `{ kind: 'fixed', initial }`, or `{ kind: 'provider', provide }`. Generated sessions are bootstrap candidates, not a guarantee every deployment accepts them. Providers initialize once on the first call; server updates rotate the session. Calls on one client execute serially to preserve session transitions. Use separate clients for independent sessions. `getSession()` returns the current readonly session, or `null` before provider initialization.

Low-level parsing uses `parseReply(source, { batchId, callId }, limits)`. Both correlation IDs are mandatory. Limits come from `defineLimits({...})` or `DEFAULT_LIMITS`. The result is a discriminated union:

```ts
type SessionUpdate =
  | { kind: 'unchanged' }
  | { kind: 'replace'; scriptSessionId: string };
type DwrReply =
  | { kind: 'success'; value: unknown; session: SessionUpdate }
  | { kind: 'remote-error'; error: unknown; session: SessionUpdate };
```

`parseReply` returns remote errors as data so session updates are preserved. `client.call` applies the update and throws `DwrRemoteError`. `serializeCall(call, { batchId, session }, limits)` accepts a resolved session from `defineSession`.

Acorn parses JavaScript syntax. Small statement, data-expression, and reply modules interpret only supported protocol forms. Zod validates envelopes and callback arguments; it cannot replace a JavaScript parser. Serialization separates envelope validation from graph encoding. Graph traversal remains custom because DWR preserves shared and cyclic object references, which recursive schema cloning would lose.

### Migration from 0.1 development API

- Replace `new DwrClient(optionalSettings)` with `createDwrClient(input, runtime)`.
- Move `timeoutMs` and `headers` into `http`; move `fetch` and `beforeAttempt` into the second runtime argument.
- Replace competing session/provider options with a tagged session mode.
- Replace `{ retries, signal }` with `callPolicy({ kind: 'read-only', retries, signal })`; use `kind: 'once'` for no retries.
- Pass both IDs to `parseReply`; inspect `reply.kind` and `reply.session.kind`.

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

`http.headers`, provider sessions, and runtime `fetch`/`beforeAttempt(signal)` are injectable. Runtime `observeResponse` optionally receives response text and correlation metadata for diagnostics or archiving; its default is a no-op. `beforeAttempt` runs for every network attempt, including retries, so consumers can share a rate limiter across clients. Redirects are rejected. Cookies are the caller's responsibility (e.g. `fetch-cookie` with `tough-cookie`).

Ky owns retry mechanics, exponential backoff/jitter and `Retry-After`. Only opted-in calls retry transient network failures and HTTP 408/429/500/502/503/504. Protocol, schema, and remote exceptions do not retry. The operation deadline covers queueing, session initialization, hooks, retries, and response streaming. Providers and hooks that ignore cancellation cannot keep the call pending beyond the deadline; their own side effects still require cooperative cancellation.

Errors: `DwrConfigurationError`, `DwrProtocolError`, `DwrRemoteError` (with structured `detail`), and `DwrTransportError` (HTTP `status` or `null`). All derive from `DwrError` with stable `code`. Cancellation and deadline errors preserve their abort reasons.

The default response limit is 16 MiB. `parseReply` additionally bounds interpreted nodes/depth; `serializeCall` bounds values/depth. Parsing uses Acorn and a narrow data interpreter. It never evaluates response JS. Do not treat it as a general JavaScript interpreter. Consumers must avoid logging raw remote errors or response objects indiscriminately.

## Dependencies and provenance

- [Acorn](https://github.com/acornjs/acorn): JavaScript syntax parsing.
- [Ky](https://github.com/sindresorhus/ky): HTTP policy and retry implementation.
- [Zod](https://github.com/colinhacks/zod): configuration and envelope validation.
- [p-queue](https://github.com/sindresorhus/p-queue): serialized calls and queued cancellation.
- TypeScript, Node test runner, tsx, and Biome: development tooling.

The DWR adapter is original TypeScript code implementing observed protocol behavior. References: [official DWR](https://github.com/directwebremoting/dwr) and the public runtime at `https://docs.tbilisi.gov.ge/architect/dwr/engine.js`. No government records, copied session tokens, or upstream runtime are distributed as fixtures; test data is synthetic.

## Development and release

```sh
npm run format
npm run check
```

CI checks Node 22 and 24, builds declarations, and inspects the packed package. Dependency updates are configured. Tests cover serialization, parsing, rejection of unsupported code, session rotation, retries, limits, cancellation, and release planning.

Pushes to `main` run validation and the version-aware npm workflow. Publication remains disabled until npm trusted publishing is configured and `NPM_PUBLISH_ENABLED=true`; no npm secret is required for normal releases. See [RELEASING.md](./RELEASING.md) for first-publication steps, version bumps, retry behavior, and the existing UNLICENSED status.
