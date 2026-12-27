import ky, { HTTPError } from 'ky';
import { abortable } from './abort.js';
import type { DwrClientConfig, DwrRuntime } from './config.js';
import { DwrError, DwrProtocolError, DwrTransportError } from './errors.js';

export class PlainCallTransport {
  constructor(
    private readonly config: DwrClientConfig,
    private readonly runtime: DwrRuntime,
  ) {}
  async post(
    path: string,
    body: string,
    retries: number,
    signal: AbortSignal,
  ): Promise<{ body: string; status: number }> {
    const pacedFetch: typeof globalThis.fetch = async (input, init) => {
      await abortable(
        Promise.resolve().then(() => this.runtime.beforeAttempt(signal)),
        signal,
      );
      signal.throwIfAborted();
      return this.runtime.fetch(input, init);
    };
    const headers = new Headers(this.config.http.headers);
    headers.set('content-type', 'text/plain;charset=UTF-8');
    try {
      const response = await abortable(
        ky.post(`${this.config.endpoint}/call/plaincall/${path}.dwr`, {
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
        }),
        signal,
      );
      return {
        body: await readLimited(response, this.config.limits.maxResponseBytes, signal),
        status: response.status,
      };
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      if (cause instanceof DwrError) throw cause;
      if (cause instanceof HTTPError)
        throw new DwrTransportError(`DWR HTTP ${cause.response.status}`, cause.response.status, {
          cause,
        });
      throw new DwrTransportError('DWR transport failed', null, { cause });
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
    for (;;) {
      const chunk = await abortable(reader.read(), signal);
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > max) throw new DwrProtocolError('Response exceeds byte limit');
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    signal.removeEventListener('abort', cancel);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
