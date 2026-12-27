import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DwrClient,
  DwrProtocolError,
  DwrRemoteError,
  DwrTransportError,
  parseReply,
  serializeCall,
} from '../src/index.js';

const session = { scriptSessionId: 'test-session', page: '/public/search.html' };
const reply = (data: string, batch = '1') =>
  `throw 'allowScriptTagRemoting is false.';\n//#DWR-REPLY\ndwr.engine.remote.handleCallback('${batch}','0',${data});`;
test('serializes escaped strings, dates, metadata and cyclic references', () => {
  const o: any = { text: '[removed]\n&=+', date: new Date(0), status: [1, 2], empty: null };
  o.self = o;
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
test('rejects unsupported arguments and metadata injection', () => {
  for (const arg of [NaN, Infinity, 9007199254740992, undefined, new Map(), new Date(NaN)]) {
    assert.throws(
      () =>
        serializeCall({ script: 'S', method: 'm', args: [arg as any] }, { batchId: '1', session }),
      DwrProtocolError,
    );
  }
  assert.throws(
    () => serializeCall({ script: '../S', method: 'm' }, { batchId: '1', session }),
    DwrProtocolError,
  );
  assert.throws(
    () => serializeCall({ script: 'S', method: 'm' }, { batchId: '1\ninjected', session }),
    DwrProtocolError,
  );
});
test('reads inline data, unicode, dates, and null without coercion', () => {
  const result: any = parseReply(
    reply('{text:"[removed]", date:new Date(-1), none:null, bool:true, n:1.25}'),
    { batchId: '1' },
  ).value;
  assert.equal(result.text, '[removed]');
  assert.equal(result.date.getTime(), -1);
  assert.equal(result.none, null);
  assert.equal(result.n, 1.25);
});
test('reads references, cycles, old callbacks, and script session updates', () => {
  const result: any = parseReply(
    `var s0={}; var s1=[]; s0.items=s1; s1[0]=s0;
    dwr.engine._remoteHandleNewScriptSession('new-session');
    dwr.engine._remoteHandleCallback('2','0',s0);`,
    { batchId: '2' },
  );
  assert.equal(result.value.items[0], result.value);
  assert.equal(result.scriptSessionId, 'new-session');
});
test('supports data-only IIFE wrapper', () => {
  assert.equal(
    parseReply("(function(){var s0={n:42}; dwr.engine.remote.handleCallback('1','0',s0);})();", {
      batchId: '1',
    }).value instanceof Object,
    false,
  );
});
test('rejects execution, prototype pollution, correlation mismatch and ambiguity', () => {
  for (const text of [
    reply('process.exit()'),
    reply('new Function("return 1")'),
    reply('{__proto__:{polluted:true}}'),
    reply('{constructor:1}'),
    reply('9007199254740993'),
    reply('1', '2'),
    reply('1') + reply('2'),
    "var s={}; s.__proto__={}; dwr.engine.remote.handleCallback('1','0',s);",
    'while(true){}',
    "throw 'different';",
    `${reply('1')};globalThis.changed=true;`,
  ])
    assert.throws(() => parseReply(text, { batchId: '1' }), DwrProtocolError);
  assert.equal((Object.prototype as any).polluted, undefined);
});
test('recognizes remote and batch exceptions', () => {
  assert.throws(
    () =>
      parseReply("dwr.engine.remote.handleException('1','0',{name:'Error',message:'no'});", {
        batchId: '1',
      }),
    DwrRemoteError,
  );
  assert.throws(
    () =>
      parseReply("dwr.engine.remote.handleBatchException({message:'no'},'1');", { batchId: '1' }),
    DwrRemoteError,
  );
});
test('enforces byte, node and depth limits', () => {
  assert.throws(
    () => parseReply(reply('[1,2,3]'), { batchId: '1', maxBytes: 10 }),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('[1,2,3]'), { batchId: '1', maxNodes: 2 }),
    DwrProtocolError,
  );
  assert.throws(
    () => parseReply(reply('[[[[1]]]]'), { batchId: '1', maxDepth: 2 }),
    DwrProtocolError,
  );
});
test('client retries only when explicitly requested and paces every attempt', async () => {
  let calls = 0,
    paced = 0;
  const client = new DwrClient({
    endpoint: 'https://example.test/dwr',
    beforeAttempt: async () => {
      paced++;
    },
    fetch: async () => {
      calls++;
      return calls === 1
        ? new Response('', { status: 503, headers: { 'retry-after': '0' } })
        : new Response(reply('42'));
    },
  });
  assert.equal(await client.call({ script: 'S', method: 'read' }, { retries: 1 }), 42);
  assert.equal(calls, 2);
  assert.equal(paced, 2);
  calls = 0;
  await assert.rejects(client.call({ script: 'S', method: 'write' }), DwrTransportError);
  assert.equal(calls, 1);
});
test('session updates are reused and response body size is bounded', async () => {
  let sent = '';
  const client = new DwrClient({
    endpoint: 'https://example.test/dwr',
    fetch: async (_input, init) => {
      // Ky provides a Request rather than init.body.
      sent = _input instanceof Request ? await _input.clone().text() : String(init?.body);
      const batch = sent.match(/batchId=(\d+)/)![1];
      return new Response(
        `${reply('null', batch)}dwr.engine.remote.handleNewScriptSession('fresh');`,
      );
    },
  });
  await client.call({ script: 'S', method: 'read' });
  await client.call({ script: 'S', method: 'read' });
  assert.match(sent, /scriptSessionId=fresh/);
  const small = new DwrClient({
    endpoint: 'https://example.test/dwr',
    maxResponseBytes: 10,
    fetch: async () => new Response(reply('1')),
  });
  await assert.rejects(small.call({ script: 'S', method: 'read' }), DwrProtocolError);
});
test('abort and total deadline cover streamed bodies', async () => {
  const controller = new AbortController();
  controller.abort();
  const client = new DwrClient({
    endpoint: 'https://example.test/dwr',
    timeoutMs: 20,
    fetch: async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(' '));
          },
        }),
      ),
  });
  await assert.rejects(
    client.call({ script: 'S', method: 'read' }, { signal: controller.signal }),
    { name: 'AbortError' },
  );
  const keepAlive = setTimeout(() => {}, 100);
  try {
    await assert.rejects(client.call({ script: 'S', method: 'read' }), { name: 'TimeoutError' });
  } finally {
    clearTimeout(keepAlive);
  }
});
