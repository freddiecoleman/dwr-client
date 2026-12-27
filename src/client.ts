import ky, { HTTPError } from 'ky';
import { DwrError, DwrProtocolError, DwrTransportError } from './errors.js';
import { parseReply } from './parse.js';
import { type DwrCall, type DwrSession, serializeCall } from './serialize.js';

export interface DwrClientOptions {
  /** DWR servlet root, e.g. https://host/application/dwr */
  endpoint: string;
  session?: DwrSession;
  sessionProvider?: (signal: AbortSignal) => Promise<DwrSession>;
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
  timeoutMs?: number;
  maxResponseBytes?: number;
  /** Invoked before EVERY network attempt, including retries. */
  beforeAttempt?: (signal: AbortSignal) => Promise<void>;
}
export interface CallOptions {
  signal?: AbortSignal;
  /** Explicit opt-in: only set for idempotent/read-only methods. Defaults to zero. */
  retries?: number;
}

export class DwrClient {
  readonly endpoint: string;
  private session: DwrSession;
  private batch = 0;
  constructor(private readonly options: DwrClientOptions) {
    const endpoint = new URL(options.endpoint);
    if (
      !['http:', 'https:'].includes(endpoint.protocol) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new DwrProtocolError(
        'Endpoint must be an HTTP(S) URL without credentials, query, or fragment',
      );
    }
    for (const n of [options.timeoutMs ?? 30_000, options.maxResponseBytes ?? 16 * 1024 * 1024]) {
      if (!Number.isSafeInteger(n) || n <= 0)
        throw new DwrProtocolError('Limits must be positive integers');
    }
    this.endpoint = endpoint.href.replace(/\/$/, '');
    this.session = options.session ?? {
      scriptSessionId: `${crypto.randomUUID().replaceAll('-', '')}/node`,
      page: '/',
    };
  }
  getSession(): Readonly<DwrSession> {
    return { ...this.session };
  }
  setSession(session: DwrSession): void {
    this.session = { ...session };
  }

  async call(call: DwrCall, options: CallOptions = {}): Promise<unknown> {
    const retries = options.retries ?? 0;
    if (!Number.isSafeInteger(retries) || retries < 0 || retries > 10)
      throw new DwrProtocolError('Retries must be between 0 and 10');
    // Bounds the entire operation, including queue waits, retry delays, and body reading.
    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 30_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    signal.throwIfAborted();
    if (this.options.sessionProvider) this.session = await this.options.sessionProvider(signal);
    const batchId = String(++this.batch);
    const body = serializeCall(call, { batchId, session: this.session });
    const requestFetch = this.options.fetch ?? globalThis.fetch;
    const pacedFetch: typeof globalThis.fetch = async (input, init) => {
      await this.options.beforeAttempt?.(signal);
      signal.throwIfAborted();
      return requestFetch(input, init);
    };
    const headers = new Headers(this.options.headers);
    headers.set('content-type', 'text/plain;charset=UTF-8');
    try {
      const response = await ky.post(
        `${this.endpoint}/call/plaincall/${call.script}.${call.method}.dwr`,
        {
          body,
          headers,
          signal,
          fetch: pacedFetch,
          redirect: 'error',
          timeout: false,
          retry: {
            limit: retries,
            methods: ['post'],
            statusCodes: [408, 429, 500, 502, 503, 504],
            backoffLimit: 5000,
            jitter: true,
          },
        },
      );
      const text = await readLimited(
        response,
        this.options.maxResponseBytes ?? 16 * 1024 * 1024,
        signal,
      );
      const reply = parseReply(text, {
        batchId,
        maxBytes: this.options.maxResponseBytes ?? 16 * 1024 * 1024,
      });
      if (reply.scriptSessionId !== undefined)
        this.session = { ...this.session, scriptSessionId: reply.scriptSessionId };
      return reply.value;
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      if (cause instanceof DwrError) throw cause;
      if (cause instanceof HTTPError)
        throw new DwrTransportError(`DWR HTTP ${cause.response.status}`, cause.response.status, {
          cause,
        });
      throw new DwrTransportError('DWR transport failed', undefined, { cause });
    }
  }
}

async function readLimited(response: Response, max: number, signal: AbortSignal): Promise<string> {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new DwrProtocolError('Response exceeds byte limit');
  }
  if (!response.body) throw new DwrProtocolError('Empty response body');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new DwrProtocolError('Response exceeds byte limit');
      }
      chunks.push(chunk.value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
