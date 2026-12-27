import type { Expression, MemberExpression, ObjectExpression, Pattern } from 'estree';
import { type Budget, fail, safeKey, safeNumber } from '../protocol.js';

/** Interprets only data expressions, never functions, operators with side effects, or host objects. */
export class DataReader {
  constructor(
    private readonly budget: Budget,
    private readonly bindings = new Map<string, unknown>(),
    private readonly parent: DataReader | null = null,
    private readonly owned = new WeakSet<object>(),
  ) {}
  scope(): DataReader {
    return new DataReader(this.budget, new Map(), this, this.owned);
  }
  declare(name: string, initial: Expression | null | undefined, depth: number): void {
    this.budget.visit(depth);
    safeKey(name);
    if (this.bindings.has(name)) fail('Duplicate data declaration');
    this.bindings.set(name, initial ? this.read(initial, depth + 1) : undefined);
  }
  read(node: Expression, depth = 0): unknown {
    this.budget.visit(depth);
    switch (node.type) {
      case 'Literal':
        if ('regex' in node || 'bigint' in node) fail('Unsupported literal');
        return typeof node.value === 'number' ? safeNumber(node.value) : node.value;
      case 'Identifier':
        return this.lookup(node.name);
      case 'UnaryExpression': {
        if (node.operator !== '-' && node.operator !== '+') fail('Unsupported unary operation');
        const number = safeNumber(this.read(node.argument, depth + 1));
        return node.operator === '-' ? -number : number;
      }
      case 'ArrayExpression': {
        const values = node.elements.map((item) => {
          if (!item || item.type === 'SpreadElement')
            fail('Sparse arrays and spreads are unsupported');
          return this.read(item, depth + 1);
        });
        this.owned.add(values);
        return values;
      }
      case 'ObjectExpression':
        return this.object(node, depth);
      case 'NewExpression': {
        const argument = node.arguments[0];
        if (
          node.callee.type !== 'Identifier' ||
          node.callee.name !== 'Date' ||
          node.arguments.length !== 1 ||
          !argument ||
          argument.type === 'SpreadElement'
        )
          fail('Only numeric Date constructors are supported');
        const date = new Date(safeNumber(this.read(argument, depth + 1)));
        if (!Number.isFinite(date.getTime())) fail('Invalid date');
        return date;
      }
      case 'MemberExpression': {
        const [object, key] = this.member(node, depth);
        if (!Object.hasOwn(object, key)) fail('Unknown member reference');
        return object[key];
      }
      default:
        return fail(`Unsupported data expression: ${node.type}`);
    }
  }
  assign(target: Pattern | MemberExpression, expression: Expression, depth: number): void {
    const value = this.read(expression, depth + 1);
    if (target.type === 'Identifier') {
      this.lookup(target.name);
      this.setBinding(target.name, value);
      return;
    }
    if (target.type !== 'MemberExpression') fail('Invalid assignment target');
    const [object, key] = this.member(target, depth);
    if (
      Array.isArray(object) &&
      (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= this.budget.limits.maxNodes)
    )
      fail('Invalid array index');
    object[key] = value;
  }
  private lookup(name: string): unknown {
    if (this.bindings.has(name)) return this.bindings.get(name);
    if (this.parent) return this.parent.lookup(name);
    return fail(`Unknown data reference: ${name}`);
  }
  private setBinding(name: string, value: unknown): void {
    if (this.bindings.has(name)) {
      this.bindings.set(name, value);
      return;
    }
    if (this.parent) {
      this.parent.setBinding(name, value);
      return;
    }
    fail(`Unknown data reference: ${name}`);
  }
  private member(node: MemberExpression, depth: number): [Record<string, unknown>, string] {
    if (node.object.type === 'Super') fail('Unsupported super reference');
    const object = this.read(node.object, depth + 1);
    const key = node.computed
      ? this.read(node.property as Expression, depth + 1)
      : node.property.type === 'Identifier'
        ? node.property.name
        : fail('Invalid property');
    if (!object || typeof object !== 'object' || !this.owned.has(object))
      fail('Member target must be a decoded data object');
    return [object as Record<string, unknown>, safeKey(key)];
  }
  private object(node: ObjectExpression, depth: number): Record<string, unknown> {
    const object: Record<string, unknown> = Object.create(null);
    this.owned.add(object);
    for (const entry of node.properties) {
      this.budget.visit(depth + 1);
      if (
        entry.type !== 'Property' ||
        entry.kind !== 'init' ||
        entry.method ||
        entry.shorthand ||
        entry.computed
      )
        fail('Unsupported object property');
      const key = safeKey(
        entry.key.type === 'Identifier'
          ? entry.key.name
          : entry.key.type === 'Literal'
            ? entry.key.value
            : fail('Invalid key'),
      );
      if (Object.hasOwn(object, key)) fail('Duplicate object property');
      object[key] = this.read(entry.value as Expression, depth + 1);
    }
    return object;
  }
}
