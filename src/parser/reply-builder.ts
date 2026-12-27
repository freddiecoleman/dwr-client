import { z } from 'zod';
import { metadataString, type ReplyCorrelation } from '../config.js';
import { fail, protocolParse } from '../protocol.js';

export type SessionUpdate =
  Readonly<{ kind: 'unchanged' }> | Readonly<{ kind: 'replace'; scriptSessionId: string }>;
export type DwrReply =
  | Readonly<{ kind: 'success'; value: unknown; session: SessionUpdate }>
  | Readonly<{ kind: 'remote-error'; error: unknown; session: SessionUpdate }>;
type Terminal = { kind: 'success'; value: unknown } | { kind: 'remote-error'; error: unknown };
const handlers = new Map<string, 'success' | 'remote-error' | 'batch-error' | 'session'>([
  ['dwr.engine.remote.handleCallback', 'success'],
  ['dwr.engine._remoteHandleCallback', 'success'],
  ['dwr.engine.remote.handleException', 'remote-error'],
  ['dwr.engine._remoteHandleException', 'remote-error'],
  ['dwr.engine.remote.handleBatchException', 'batch-error'],
  ['dwr.engine._remoteHandleBatchException', 'batch-error'],
  ['dwr.engine.remote.handleNewScriptSession', 'session'],
  ['dwr.engine._remoteHandleNewScriptSession', 'session'],
]);
export class ReplyBuilder {
  private terminal: Terminal | null = null;
  private session: SessionUpdate = { kind: 'unchanged' };
  constructor(private readonly correlation: ReplyCorrelation) {}
  assertDataAllowed(): void {
    if (this.terminal !== null) fail('Data mutation after a terminal reply is unsupported');
  }
  accept(name: string, args: unknown[]): void {
    const kind = handlers.get(name);
    if (!kind) fail(`Unsupported remote instruction: ${name}`);
    if (kind === 'session') {
      const [id] = protocolParse(z.tuple([metadataString.min(1)]), args);
      if (this.session.kind !== 'unchanged') fail('Multiple session updates in one reply');
      this.session = { kind: 'replace', scriptSessionId: id };
      return;
    }
    this.assertDataAllowed();
    if (kind === 'batch-error') {
      const [error] = protocolParse(
        z.union([
          z.tuple([z.unknown()]),
          z.tuple([z.unknown(), z.literal(this.correlation.batchId).nullable()]),
        ]),
        args,
      );
      this.terminal = { kind: 'remote-error', error };
      return;
    }
    const [, , value] = protocolParse(
      z.tuple([
        z.literal(this.correlation.batchId),
        z.literal(this.correlation.callId),
        z.unknown(),
      ]),
      args,
    );
    this.terminal = kind === 'success' ? { kind, value } : { kind, error: value };
  }
  finish(): DwrReply {
    if (this.terminal === null) fail('Expected one terminal DWR reply');
    return Object.freeze({ ...this.terminal, session: Object.freeze(this.session) });
  }
}
