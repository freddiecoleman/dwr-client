import PQueue from 'p-queue';
import { abortable } from './abort.js';
import {
  type CallPolicy,
  callPolicy,
  type DwrClientConfig,
  type DwrClientInput,
  type DwrRuntime,
  type DwrRuntimeInput,
  type DwrSession,
  defineClientConfig,
  defineRuntime,
  NO_RETRY,
} from './config.js';
import { DwrRemoteError } from './errors.js';
import { parseReply } from './parse.js';
import { callSchema, type DwrCallInput, protocolParse } from './protocol.js';
import { serializeCall } from './serialize.js';
import { SessionController } from './session.js';
import { PlainCallTransport } from './transport.js';

export class DwrClient {
  readonly config: DwrClientConfig;
  private readonly queue = new PQueue({ concurrency: 1 });
  private readonly sessions: SessionController;
  private readonly transport: PlainCallTransport;
  private readonly runtime: DwrRuntime;
  private batch = 0;
  constructor(config: DwrClientConfig, runtime: DwrRuntime = defineRuntime()) {
    this.config = defineClientConfig(config);
    this.runtime = defineRuntime(runtime);
    this.sessions = new SessionController(this.config.session);
    this.transport = new PlainCallTransport(this.config, this.runtime);
  }
  getSession(): DwrSession | null {
    return this.sessions.snapshot();
  }
  /** Calls on one client are serialized to preserve server session transitions. */
  async call(input: DwrCallInput, policy: CallPolicy = NO_RETRY): Promise<unknown> {
    const call = protocolParse(callSchema, input);
    const execution = callPolicy(policy);
    const timeout = AbortSignal.timeout(this.config.http.timeoutMs);
    const signal =
      execution.signal === null ? timeout : AbortSignal.any([execution.signal, timeout]);
    signal.throwIfAborted();
    return this.queue.add(
      async () => {
        signal.throwIfAborted();
        const session = await this.sessions.get(signal);
        const correlation = { batchId: String(++this.batch), callId: '0' };
        const body = serializeCall(
          call,
          { batchId: correlation.batchId, session },
          this.config.limits,
        );
        const response = await this.transport.post(
          `${call.script}.${call.method}`,
          body,
          execution.kind === 'once' ? 0 : execution.retries,
          signal,
        );
        await abortable(
          Promise.resolve().then(() => this.runtime.observeResponse({ ...response, correlation })),
          signal,
        );
        const reply = parseReply(response.body, correlation, this.config.limits);
        signal.throwIfAborted();
        this.sessions.apply(reply.session);
        if (reply.kind === 'remote-error') throw new DwrRemoteError(reply.error);
        return reply.value;
      },
      { signal },
    );
  }
}
/** Convenient input boundary. Use the constructor with resolved configurations for dependency injection. */
export function createDwrClient(input: DwrClientInput, runtime: DwrRuntimeInput = {}): DwrClient {
  return new DwrClient(defineClientConfig(input), defineRuntime(runtime));
}
