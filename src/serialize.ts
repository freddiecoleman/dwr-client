import { z } from 'zod';
import {
  DEFAULT_LIMITS,
  type DwrSession,
  metadataString,
  type ProtocolLimits,
  protocolLimitsSchema,
  sessionSchema,
} from './config.js';
import { callSchema, type DwrCallInput, fail, protocolParse } from './protocol.js';
import { ValueWriter } from './serializer/value-writer.js';

export type { DwrSession } from './config.js';
export type { DwrCall, DwrCallInput, DwrValue } from './protocol.js';
export interface RequestContext {
  readonly batchId: string;
  readonly session: DwrSession;
}
const contextSchema = z.strictObject({ batchId: metadataString.min(1), session: sessionSchema });

export function serializeCall(
  input: DwrCallInput,
  context: RequestContext,
  limits: ProtocolLimits = DEFAULT_LIMITS,
): string {
  const call = protocolParse(callSchema, input);
  const metadata = protocolParse(contextSchema, context);
  const resolved = protocolParse(protocolLimitsSchema, limits);
  const values = new ValueWriter(resolved);
  call.args.forEach((value, index) => {
    values.write(value, `c0-param${index}`);
  });
  const { session } = metadata;
  const body = [
    'callCount=1',
    `windowName=${session.windowName}`,
    'nextReverseAjaxIndex=0',
    `c0-scriptName=${call.script}`,
    `c0-methodName=${call.method}`,
    'c0-id=0',
    ...values.lines(),
    `batchId=${metadata.batchId}`,
    'instanceId=0',
    `page=${encodeURIComponent(session.page)}`,
    `httpSessionId=${session.httpSessionId}`,
    `scriptSessionId=${session.scriptSessionId}`,
    '',
  ].join('\n');
  if (Buffer.byteLength(body) > resolved.maxRequestBytes) fail('Request exceeds byte limit');
  return body;
}
