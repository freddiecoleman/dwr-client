import { z } from 'zod';
import { DwrConfigurationError } from './errors.js';

const positive = z.number().int().positive().safe();
export const metadataString = z
  .string()
  .max(8192)
  .regex(/^[^\r\n]*$/)
  .refine((value) => {
    try {
      encodeURIComponent(value);
      return true;
    } catch {
      return false;
    }
  }, 'Invalid Unicode metadata');
export const sessionSchema = z
  .strictObject({
    scriptSessionId: metadataString.min(1),
    httpSessionId: metadataString.default(''),
    page: metadataString.default('/'),
    windowName: metadataString.default(''),
  })
  .readonly();
export type DwrSession = z.output<typeof sessionSchema>;
export type SessionProvider = (signal: AbortSignal) => Promise<z.input<typeof sessionSchema>>;
const callable = <T>() =>
  z.custom<T>((value) => typeof value === 'function', 'Expected a function');

export const protocolLimitsSchema = z
  .strictObject({
    maxRequestBytes: positive.default(16 * 1024 * 1024),
    maxResponseBytes: positive.default(16 * 1024 * 1024),
    maxNodes: positive.default(200_000),
    maxTokens: positive.default(500_000),
    maxDepth: positive.max(256).default(100),
    maxValues: positive.default(100_000),
  })
  .readonly();
export type ProtocolLimits = z.output<typeof protocolLimitsSchema>;
export const DEFAULT_LIMITS: ProtocolLimits = protocolLimitsSchema.parse({});

const endpointSchema = z.string().transform((input, ctx) => {
  try {
    const url = new URL(input);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.href.replace(/\/$/, '');
  } catch {
    ctx.addIssue({
      code: 'custom',
      message: 'Expected an HTTP(S) servlet URL without credentials, query, or fragment',
    });
    return z.NEVER;
  }
});
const sessionSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('generated'), page: metadataString.default('/') }).readonly(),
  z.strictObject({ kind: z.literal('fixed'), initial: sessionSchema }).readonly(),
  z.strictObject({ kind: z.literal('provider'), provide: callable<SessionProvider>() }).readonly(),
]);
export const clientConfigSchema = z
  .strictObject({
    endpoint: endpointSchema,
    session: sessionSourceSchema.prefault({ kind: 'generated' }),
    http: z
      .strictObject({
        timeoutMs: positive.max(2_147_483_647).default(30_000),
        headers: z
          .record(z.string(), z.string())
          .default({})
          .refine((value) => {
            try {
              new Headers(value);
              return true;
            } catch {
              return false;
            }
          }, 'Invalid HTTP headers')
          .readonly(),
      })
      .prefault({})
      .readonly(),
    limits: protocolLimitsSchema.prefault({}),
  })
  .readonly();
export type DwrClientConfig = z.output<typeof clientConfigSchema>;
export type DwrClientInput = z.input<typeof clientConfigSchema>;

export const correlationSchema = z
  .strictObject({ batchId: metadataString.min(1), callId: metadataString.min(1) })
  .readonly();
export type ReplyCorrelation = z.output<typeof correlationSchema>;
export type ResponseObservation = Readonly<{
  correlation: ReplyCorrelation;
  body: string;
  status: number;
}>;
export const runtimeSchema = z
  .strictObject({
    fetch: callable<typeof globalThis.fetch>().default(() => globalThis.fetch),
    beforeAttempt: callable<(signal: AbortSignal) => Promise<void>>().default(() => async () => {}),
    observeResponse: callable<(response: ResponseObservation) => Promise<void>>().default(
      () => async () => {},
    ),
  })
  .readonly();
export type DwrRuntime = z.output<typeof runtimeSchema>;
export type DwrRuntimeInput = z.input<typeof runtimeSchema>;

const signalSchema = z.instanceof(AbortSignal).nullable().default(null);
export const callPolicySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('once'), signal: signalSchema }).readonly(),
  z
    .strictObject({
      kind: z.literal('read-only'),
      retries: z.number().int().min(1).max(10).default(3),
      signal: signalSchema,
    })
    .readonly(),
]);
export type CallPolicy = z.output<typeof callPolicySchema>;
export const NO_RETRY: CallPolicy = callPolicySchema.parse({ kind: 'once' });

/** Boundary factories resolve defaults once; internal configuration has no optional properties. */
export function defineClientConfig(input: DwrClientInput): DwrClientConfig {
  return validated(clientConfigSchema, input);
}
export function defineRuntime(input: DwrRuntimeInput = {}): DwrRuntime {
  return validated(runtimeSchema, input);
}
export function defineLimits(input: z.input<typeof protocolLimitsSchema>): ProtocolLimits {
  return validated(protocolLimitsSchema, input);
}
export function defineSession(input: z.input<typeof sessionSchema>): DwrSession {
  return validated(sessionSchema, input);
}
export function callPolicy(input: z.input<typeof callPolicySchema>): CallPolicy {
  return validated(callPolicySchema, input);
}
function validated<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  try {
    return schema.parse(input);
  } catch (cause) {
    throw new DwrConfigurationError('Invalid DWR configuration', { cause });
  }
}
