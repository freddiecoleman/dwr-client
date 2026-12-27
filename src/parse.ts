import { parse } from 'acorn';
import type { Program, Statement } from 'estree';
import {
  correlationSchema,
  DEFAULT_LIMITS,
  type ProtocolLimits,
  protocolLimitsSchema,
  type ReplyCorrelation,
} from './config.js';
import { DwrProtocolError } from './errors.js';
import { DataReader } from './parser/data-reader.js';
import { type DwrReply, ReplyBuilder } from './parser/reply-builder.js';
import { StatementReader } from './parser/statements.js';
import { Budget, fail, protocolParse } from './protocol.js';

export type { DwrReply, SessionUpdate } from './parser/reply-builder.js';

/** Acorn reads syntax; the data reader and Zod callback schemas enforce the supported DWR subset. */
export function parseReply(
  source: string,
  correlation: ReplyCorrelation,
  limits: ProtocolLimits = DEFAULT_LIMITS,
): DwrReply {
  const resolvedLimits = protocolParse(protocolLimitsSchema, limits);
  const expected = protocolParse(correlationSchema, correlation);
  if (Buffer.byteLength(source) > resolvedLimits.maxResponseBytes)
    fail('Response exceeds byte limit');
  const budget = new Budget(resolvedLimits);
  try {
    const program = parse(source, {
      ecmaVersion: 2020,
      onToken: () => budget.token(),
    }) as unknown as Program;
    const reply = new ReplyBuilder(expected);
    new StatementReader(budget, reply).read(program.body as Statement[], new DataReader(budget));
    return reply.finish();
  } catch (cause) {
    if (cause instanceof DwrProtocolError) throw cause;
    throw new DwrProtocolError('Invalid or unsupported DWR response', { cause });
  }
}
