import type { ProtocolLimits } from '../config.js';
import { fail, safeNumber } from '../protocol.js';

/** Graph traversal is necessary for DWR references; primitive and envelope validation stay separate. */
export class ValueWriter {
  private readonly fields = new Map<string, string>();
  private readonly references = new Map<object, string>();
  private count = 0;
  private sequence = 0;
  constructor(private readonly limits: ProtocolLimits) {}
  write(value: unknown, key: string, depth = 0): void {
    if (++this.count > this.limits.maxValues || depth > this.limits.maxDepth)
      fail('Request exceeds graph limits');
    this.fields.set(key, this.encode(value, key, depth));
  }
  lines(): string[] {
    return Array.from(this.fields, ([key, value]) => `${key}=${value}`);
  }
  private encode(value: unknown, key: string, depth: number): string {
    if (value === null) return 'null:null';
    switch (typeof value) {
      case 'boolean':
        return `boolean:${value}`;
      case 'number':
        return `number:${safeNumber(value)}`;
      case 'string':
        return `string:${this.uri(value)}`;
      case 'object':
        return value instanceof Date ? this.date(value) : this.graph(value, key, depth);
      default:
        return fail(`Unsupported request value: ${typeof value}`);
    }
  }
  private date(value: Date): string {
    const time = value.getTime();
    if (!Number.isFinite(time)) fail('Invalid Date');
    return `date:${time}`;
  }
  private graph(value: object, key: string, depth: number): string {
    const previous = this.references.get(value);
    if (previous) return `reference:${previous}`;
    const keys = this.keys(value);
    this.references.set(value, key);
    const entries = keys.map((property) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, property);
      if (!descriptor || !('value' in descriptor)) fail('Accessors are unsupported');
      const child = `c0-e${++this.sequence}`;
      this.write(descriptor.value, child, depth + 1);
      return `${Array.isArray(value) ? '' : `${this.uri(property)}:`}reference:${child}`;
    });
    return Array.isArray(value)
      ? `array:[${entries.join(',')}]`
      : `Object_Object:{${entries.join(',')}}`;
  }
  private keys(value: object): string[] {
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      fail('Expected a plain object or array');
    if (Object.getOwnPropertySymbols(value).length) fail('Symbol keys are unsupported');
    const keys = Object.keys(value);
    if (
      Array.isArray(value) &&
      (keys.length !== value.length || keys.some((key, index) => key !== String(index)))
    )
      fail('Expected a dense array without custom properties');
    return keys;
  }
  private uri(value: string): string {
    try {
      return encodeURIComponent(value);
    } catch {
      return fail('String contains unpaired Unicode surrogates');
    }
  }
}
