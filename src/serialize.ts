import { DwrProtocolError } from './errors.js';

export type DwrValue =
  null | boolean | number | string | Date | DwrValue[] | { [key: string]: DwrValue };
export interface DwrSession {
  scriptSessionId: string;
  httpSessionId?: string;
  page?: string;
  windowName?: string;
}
export interface DwrCall {
  script: string;
  method: string;
  args?: readonly DwrValue[];
}
export interface SerializeOptions {
  batchId: string;
  session: DwrSession;
  maxDepth?: number;
  maxValues?: number;
}
const identifier = /^[A-Za-z_$][\w$]*$/;
export function assertIdentifier(value: string): void {
  if (!identifier.test(value)) throw new DwrProtocolError('Invalid script or method identifier');
}
function lineValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new DwrProtocolError('Invalid newline in DWR metadata');
  return value;
}

/** DWR 2/3 plain-call serializer; supports shared and cyclic object references. */
export function serializeCall(call: DwrCall, options: SerializeOptions): string {
  assertIdentifier(call.script);
  assertIdentifier(call.method);
  const fields = new Map<string, string>();
  const seen = new Map<object, string>();
  let counter = 0;
  let count = 0;
  const encode = (value: DwrValue, key: string, depth: number): void => {
    if (++count > (options.maxValues ?? 100_000) || depth > (options.maxDepth ?? 100)) {
      throw new DwrProtocolError('Request exceeds serialization limits');
    }
    fields.set(key, '');
    if (value === null) fields.set(key, 'null:null');
    else if (typeof value === 'string') fields.set(key, `string:${encodeURIComponent(value)}`);
    else if (typeof value === 'boolean') fields.set(key, `boolean:${value}`);
    else if (typeof value === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        throw new DwrProtocolError('Numbers must be finite and integers must be safe');
      }
      fields.set(key, `number:${value}`);
    } else if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) throw new DwrProtocolError('Invalid Date');
      fields.set(key, `date:${value.getTime()}`);
    } else if (typeof value === 'object') {
      const previous = seen.get(value);
      if (previous) {
        fields.set(key, `reference:${previous}`);
        return;
      }
      if (
        !Array.isArray(value) &&
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      ) {
        throw new DwrProtocolError('Only plain objects, arrays, and Dates are supported');
      }
      if (Object.getOwnPropertySymbols(value).length)
        throw new DwrProtocolError('Symbol keys are unsupported');
      if (
        Array.isArray(value) &&
        (Object.keys(value).length !== value.length ||
          Object.keys(value).some((key, index) => key !== String(index)))
      )
        throw new DwrProtocolError('Only dense arrays without custom properties are supported');
      seen.set(value, key);
      const refs: string[] = [];
      for (const property of Object.keys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, property)!;
        if (!('value' in descriptor)) throw new DwrProtocolError('Accessors are not supported');
        const child = `c0-e${++counter}`;
        encode(descriptor.value as DwrValue, child, depth + 1);
        refs.push(
          `${Array.isArray(value) ? '' : `${encodeURIComponent(property)}:`}reference:${child}`,
        );
      }
      if (Array.isArray(value) && refs.length !== value.length)
        throw new DwrProtocolError('Sparse arrays are not supported');
      fields.set(
        key,
        Array.isArray(value) ? `array:[${refs.join(',')}]` : `Object_Object:{${refs.join(',')}}`,
      );
    } else throw new DwrProtocolError(`Unsupported argument type: ${typeof value}`);
  };
  (call.args ?? []).forEach((arg, index) => {
    encode(arg, `c0-param${index}`, 0);
  });
  const { session } = options;
  return [
    'callCount=1',
    `windowName=${lineValue(session.windowName ?? '')}`,
    'nextReverseAjaxIndex=0',
    `c0-scriptName=${call.script}`,
    `c0-methodName=${call.method}`,
    'c0-id=0',
    ...Array.from(fields, ([key, value]) => `${key}=${value}`),
    `batchId=${lineValue(options.batchId)}`,
    'instanceId=0',
    `page=${encodeURIComponent(session.page ?? '/')}`,
    `httpSessionId=${lineValue(session.httpSessionId ?? '')}`,
    `scriptSessionId=${lineValue(session.scriptSessionId)}`,
    '',
  ].join('\n');
}
