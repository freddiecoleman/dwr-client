import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callPolicy,
  createDwrClient,
  DwrConfigurationError,
  DwrProtocolError,
  DwrRemoteError,
  DwrTransportError,
  defineClientConfig,
  defineLimits,
  defineSession,
  parseReply,
  serializeCall,
} from '../src/index.js';

const session = defineSession({ scriptSessionId: 'test-session', page: '/public/search.html' });
const correlation = { batchId: '1', callId: '0' };
const reply = (data: string, batch = '1') =>
  `throw 'allowScriptTagRemoting is false.';\n//#DWR-REPLY\ndwr.engine.remote.handleCallback('${batch}','0',${data});`;
function success(source: string): any {
  const parsed = parseReply(source, correlation);
  assert.equal(parsed.kind, 'success');
  return parsed.kind === 'success' ? parsed.value : undefined;
}
const request = { script: 'S', method: 'read' };

test('configuration is resolved, immutable and rejects unknown/conflicting settings', () => {
  const config = defineClientConfig({ endpoint: 'https://example.test/dwr' });
  assert.equal(config.http.timeoutMs, 30000);
  assert.equal(config.limits.maxDepth, 100);
  assert.ok(
    Object.isFrozen(config) && Object.isFrozen(config.http) && Object.isFrozen(config.limits),
  );
  for (const invalid of [
    { endpoint: 'https://user:pass@example.test/dwr' },
    { endpoint: 'https://example.test', typo: true },
    { endpoint: 'https://example.test', http: { timeoutMs: NaN } },
    { endpoint: 'https://example.test', http: { headers: { bad: 'line\nvalue' } } },
    { endpoint: 'https://example.test', session: { kind: 'generated', page: '\ud800' } },
    { endpoint: 'https://example.test', session: { kind: 'generated', provide: () => session } },
  ]) {
    assert.throws(() => defineClientConfig(invalid as any), DwrConfigurationError);
  }
});
test('retry policies are explicit and validated', () => {
  assert.deepEqual(callPolicy({ kind: 'once' }), { kind: 'once', signal: null });
  assert.equal(callPolicy({ kind: 'read-only' }).kind, 'read-only');
  assert.throws(() => callPolicy({ kind: 'once', retries: 2 } as any), DwrConfigurationError);
  assert.throws(() => callPolicy({ kind: 'read-only', retries: Infinity }), DwrConfigurationError);
});
test('serializes escaped strings, dates, metadata and cyclic/shared references', () => {
  const o: any = { text: '[removed]\n&=+', date: new Date(0), status: [1, 2], empty: null };
  o.self = o;
  o.alias = o.status;
  const body = serializeCall(
    { script: 'Service', method: 'search', args: [o] },
    { batchId: '1', session },
  );
  assert.match(body, /string:%E1%83/);
  assert.match(body, /%0A%26%3D%2B/);
  assert.match(body, /date:0/);
  assert.match(body, /reference:c0-param0/);
  assert.match(body, /page=%2Fpublic%2Fsearch.html/);
});
test('rejects unsupported arguments, sparse/custom arrays, getters and invalid Unicode', () => {
  let read = false;
  const getter = {
    get x() {
      read = true;
      return 1;
    },
  };
  const custom: any = [1];
  custom.extra = 2;
  for (const value of [
    NaN,
    Infinity,
    9007199254740992,
    undefined,
    new Map(),
    new Date(NaN),
    getter,
    custom,
    new Array(2),
    '\ud800',
  ])
    assert.throws(
      () => serializeCall({ ...request, args: [value as any] }, { batchId: '1', session }),
      DwrProtocolError,
    );
  assert.equal(read, false);
});
test('validates all parser and serializer limits including NaN and Infinity', () => {
  for (const value of [NaN, Infinity, 0, -1, 1.5])
    assert.throws(() => defineLimits({ maxNodes: value }), DwrConfigurationError);
  assert.throws(
    () =>
      serializeCall(
        { ...request, args: ['x'.repeat(100)] },
        { batchId: '1', session },
        defineLimits({ maxRequestBytes: 50 }),
      ),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('[1,2,3]'), correlation, defineLimits({ maxTokens: 2 })),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('[1,2,3]'), correlation, defineLimits({ maxNodes: 2 })),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('[[[[1]]]]'), correlation, defineLimits({ maxDepth: 2 })),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('1'), correlation, defineLimits({ maxResponseBytes: 10 })),
    DwrProtocolError,
  );
});
test('metadata injection fails at the boundary', () => {
  assert.throws(() => defineSession({ scriptSessionId: 'a\nb' }), DwrConfigurationError);
  assert.throws(
    () => serializeCall({ script: '../S', method: 'm' }, { batchId: '1', session }),
    DwrProtocolError,
  );
  assert.throws(
    () => serializeCall(request, { batchId: '1\ninjected', session }),
    DwrProtocolError,
  );
});
test('reads inline data and explicit unchanged session state', () => {
  const parsed = parseReply(
    reply('{text:"[removed]",date:new Date(-1),none:null,bool:true,n:1.25}'),
    correlation,
  );
  assert.deepEqual(parsed.session, { kind: 'unchanged' });
  const result = success(reply('{text:"[removed]",date:new Date(-1),none:null,n:1.25}'));
  assert.equal(result.text, '[removed]');
  assert.equal(result.date.getTime(), -1);
  assert.equal(result.none, null);
  assert.equal(result.n, 1.25);
});
test('reads references, cycles, legacy callbacks and session updates', () => {
  const parsed = parseReply(
    "var s0={};var s1=[];s0.items=s1;s1[0]=s0;dwr.engine._remoteHandleNewScriptSession('new');dwr.engine._remoteHandleCallback('1','0',s0);",
    correlation,
  );
  assert.equal(parsed.kind, 'success');
  if (parsed.kind === 'success') {
    const v = parsed.value as any;
    assert.equal(v.items[0], v);
  }
  assert.deepEqual(parsed.session, { kind: 'replace', scriptSessionId: 'new' });
});
test('data-only IIFE scopes support shadowing and do not leak local bindings', () => {
  const value = success(
    "var a=1;var o={};(function(){var a=2;o.n=a;})();dwr.engine.remote.handleCallback('1','0',[a,o]);",
  );
  assert.equal(value[0], 1);
  assert.equal(value[1].n, 2);
  assert.throws(
    () => success("(function(){var local=2;})();dwr.engine.remote.handleCallback('1','0',local);"),
    DwrProtocolError,
  );
});
test('rejects executable code, unsafe keys, correlation mismatch and conflicting terminals', () => {
  for (const text of [
    reply('process.exit()'),
    reply('new Function("return 1")'),
    reply('{__proto__:{polluted:true}}'),
    reply('{constructor:1}'),
    reply('9007199254740993'),
    reply('1', '2'),
    reply('1') + reply('2'),
    "var s={};s.__proto__={};dwr.engine.remote.handleCallback('1','0',s);",
    'while(true){}',
    "throw 'different';",
    `${reply('1')};globalThis.changed=true;`,
    `${reply('1')};dwr.engine.remote.handleException('1','0',{});`,
  ])
    assert.throws(() => parseReply(text, correlation), DwrProtocolError);
  assert.equal((Object.prototype as any).polluted, undefined);
});
test('rejects data mutation after terminal callback', () => {
  assert.throws(
    () => parseReply("var s={a:1};dwr.engine.remote.handleCallback('1','0',s);s.a=2;", correlation),
    DwrProtocolError,
  );
});
test('remote exceptions are discriminated data and preserve session updates', () => {
  for (const handler of [
    "handleException('1','0',{message:'no'})",
    "handleBatchException({message:'no'},'1')",
    "handleBatchException({message:'no'})",
  ]) {
    const result = parseReply(
      `dwr.engine.remote.handleNewScriptSession('new');dwr.engine.remote.${handler};`,
      correlation,
    );
    assert.equal(result.kind, 'remote-error');
    assert.equal(result.session.kind, 'replace');
  }
});
test('client retries only opted-in reads and paces each attempt', async () => {
  let calls = 0,
    paced = 0;
  const client = createDwrClient(
    { endpoint: 'https://example.test/dwr' },
    {
      beforeAttempt: async () => {
        paced++;
      },
      fetch: async () => {
        calls++;
        return calls === 1
          ? new Response('', { status: 503, headers: { 'retry-after': '0' } })
          : new Response(reply('42'));
      },
    },
  );
  assert.equal(await client.call(request, callPolicy({ kind: 'read-only', retries: 1 })), 42);
  assert.equal(calls, 2);
  assert.equal(paced, 2);
  calls = 0;
  await assert.rejects(client.call(request), DwrTransportError);
  assert.equal(calls, 1);
});
test('provider initializes once, concurrent calls serialize, and error replies rotate sessions', async () => {
  let providers = 0,
    active = 0,
    maxActive = 0;
  const sent: string[] = [];
  const client = createDwrClient(
    {
      endpoint: 'https://example.test/dwr',
      session: {
        kind: 'provider',
        provide: async () => {
          providers++;
          return { scriptSessionId: 'initial' };
        },
      },
    },
    {
      fetch: async (input) => {
        active++;
        maxActive = Math.max(maxActive, active);
        const body = await (input as Request).clone().text();
        sent.push(body);
        const batch = body.match(/batchId=(\d+)/)![1];
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return new Response(
          batch === '1'
            ? "dwr.engine.remote.handleNewScriptSession('rotated');dwr.engine.remote.handleException('1','0',{message:'retry later'});"
            : reply('null', batch),
        );
      },
    },
  );
  const results = await Promise.allSettled([client.call(request), client.call(request)]);
  assert.equal(results[0]!.status, 'rejected');
  assert.equal(results[1]!.status, 'fulfilled');
  assert.equal(providers, 1);
  assert.equal(maxActive, 1);
  assert.match(sent[1]!, /scriptSessionId=rotated/);
  assert.equal(client.getSession()?.scriptSessionId, 'rotated');
});
test('provider and scheduling hooks that ignore cancellation cannot exceed deadline', async () => {
  const keepAlive = setTimeout(() => {}, 200);
  try {
    const client = createDwrClient({
      endpoint: 'https://example.test/dwr',
      http: { timeoutMs: 15 },
      session: { kind: 'provider', provide: () => new Promise(() => {}) },
    });
    await assert.rejects(client.call(request), { name: 'TimeoutError' });
    const scheduled = createDwrClient(
      { endpoint: 'https://example.test/dwr', http: { timeoutMs: 15 } },
      { beforeAttempt: () => new Promise(() => {}) },
    );
    await assert.rejects(scheduled.call(request), { name: 'TimeoutError' });
  } finally {
    clearTimeout(keepAlive);
  }
});
test('cancels queued work without blocking subsequent calls or issuing extra fetches', async () => {
  const controller = new AbortController();
  let calls = 0;
  const c = createDwrClient(
    { endpoint: 'https://example.test/dwr' },
    {
      fetch: async (input) => {
        calls++;
        const batch = (await (input as Request).clone().text()).match(/batchId=(\d+)/)![1];
        await new Promise((r) => setTimeout(r, 20));
        return new Response(reply('1', batch));
      },
    },
  );
  const first = c.call(request);
  const cancelled = c.call(request, callPolicy({ kind: 'once', signal: controller.signal }));
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  await first;
  await c.call(request);
  assert.equal(calls, 2);
});
test('streaming response size and deadline are enforced', async () => {
  const small = createDwrClient(
    { endpoint: 'https://example.test/dwr', limits: { maxResponseBytes: 10 } },
    { fetch: async () => new Response(reply('1')) },
  );
  await assert.rejects(small.call(request), DwrProtocolError);
  const c = createDwrClient(
    { endpoint: 'https://example.test/dwr', http: { timeoutMs: 15 } },
    {
      fetch: async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(' '));
            },
          }),
        ),
    },
  );
  const keepAlive = setTimeout(() => {}, 100);
  try {
    await assert.rejects(c.call(request), { name: 'TimeoutError' });
  } finally {
    clearTimeout(keepAlive);
  }
});
test('raw response observation is opt-in and method errors are surfaced by the client', async () => {
  const observations: unknown[] = [];
  const c = createDwrClient(
    { endpoint: 'https://example.test/dwr' },
    {
      observeResponse: async (r) => {
        observations.push(r);
      },
      fetch: async () => new Response("dwr.engine.remote.handleException('1','0',{message:'no'});"),
    },
  );
  await assert.rejects(c.call(request), DwrRemoteError);
  assert.equal(observations.length, 1);
});
