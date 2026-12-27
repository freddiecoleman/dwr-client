import { z } from 'zod';
import type { ProtocolLimits } from './config.js';
import { DwrProtocolError } from './errors.js';

export type DwrValue =
  null | boolean | number | string | Date | DwrValue[] | { [key: string]: DwrValue };
// Do not recursively Zod-parse the graph: doing so would destroy shared/cyclic references.
export const callSchema = z
  .strictObject({
    script: z.string().regex(/^[A-Za-z_$][\w$]*$/),
    method: z.string().regex(/^[A-Za-z_$][\w$]*$/),
    args: z.array(z.custom<DwrValue>()).default([]),
  })
  .readonly();
export type DwrCall = z.output<typeof callSchema>;
export type DwrCallInput = z.input<typeof callSchema>;
export function protocolParse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  try {
    return schema.parse(input);
  } catch (cause) {
    throw new DwrProtocolError('Invalid DWR data or metadata', { cause });
  }
}
export function fail(message: string): never {
  throw new DwrProtocolError(message);
}
export function safeNumber(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (Number.isInteger(value) && !Number.isSafeInteger(value))
  )
    fail('Expected a finite, precisely representable number');
  return value;
}
export function safeKey(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') fail('Invalid property key');
  const key = String(value);
  if (['__proto__', 'prototype', 'constructor'].includes(key)) fail('Unsafe property key');
  return key;
}
export class Budget {
  private nodes = 0;
  private tokens = 0;
  constructor(readonly limits: ProtocolLimits) {}
  visit(depth: number): void {
    if (++this.nodes > this.limits.maxNodes || depth > this.limits.maxDepth)
      fail('Response exceeds AST limits');
  }
  token(): void {
    if (++this.tokens > this.limits.maxTokens) fail('Response exceeds token limit');
  }
}
