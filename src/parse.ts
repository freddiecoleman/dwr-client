import { parse } from 'acorn';
import type { Expression, MemberExpression, Pattern, Program, Statement } from 'estree';
import { DwrProtocolError, DwrRemoteError } from './errors.js';

export interface ParseOptions {
  batchId: string;
  callId?: string;
  maxBytes?: number;
  maxNodes?: number;
  maxDepth?: number;
}
export interface DwrReply {
  value: unknown;
  scriptSessionId?: string;
}
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
function fail(message: string): never {
  throw new DwrProtocolError(message);
}

/** Reads an allowlisted data AST. No response code is executed. */
export function parseReply(source: string, options: ParseOptions): DwrReply {
  if (Buffer.byteLength(source) > (options.maxBytes ?? 16 * 1024 * 1024))
    fail('Response exceeds byte limit');
  let program: Program;
  try {
    program = parse(source, { ecmaVersion: 2020 }) as unknown as Program;
  } catch (cause) {
    throw new DwrProtocolError('Invalid JavaScript response', { cause });
  }
  const variables = new Map<string, unknown>();
  const owned = new WeakSet<object>();
  const replies: unknown[] = [];
  let session: string | undefined;
  let exception: unknown;
  let hasException = false;
  let visited = 0;
  const touch = (depth: number) => {
    if (++visited > (options.maxNodes ?? 200_000) || depth > (options.maxDepth ?? 100))
      fail('Response exceeds AST limits');
  };
  const property = (n: MemberExpression, depth: number): string => {
    const key = n.computed
      ? value(n.property as Expression, depth + 1)
      : n.property.type === 'Identifier'
        ? n.property.name
        : fail('Invalid property');
    if (typeof key !== 'string' && typeof key !== 'number') fail('Invalid property key');
    if (forbidden.has(String(key))) fail('Unsafe property key');
    return String(key);
  };
  const path = (n: Expression | Pattern): string => {
    if (n.type === 'Identifier') return n.name;
    if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier')
      return `${path(n.object as Expression)}.${n.property.name}`;
    return '';
  };
  const safeNumber = (n: number): number => {
    if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)))
      fail('Unsafe numeric value');
    return n;
  };
  const value = (n: Expression, depth: number): unknown => {
    touch(depth);
    switch (n.type) {
      case 'Literal':
        if ('regex' in n || 'bigint' in n) fail('Unsupported literal');
        return typeof n.value === 'number' ? safeNumber(n.value) : n.value;
      case 'Identifier':
        if (!variables.has(n.name)) fail(`Unknown data reference: ${n.name}`);
        return variables.get(n.name);
      case 'UnaryExpression': {
        if (n.operator !== '-' && n.operator !== '+') fail('Unsupported unary operation');
        const operand = value(n.argument, depth + 1);
        if (typeof operand !== 'number') fail('Expected numeric operand');
        return safeNumber(n.operator === '-' ? -operand : operand);
      }
      case 'ArrayExpression': {
        const result: unknown[] = [];
        owned.add(result);
        for (const item of n.elements) {
          if (!item || item.type === 'SpreadElement')
            fail('Sparse arrays and spreads are unsupported');
          result.push(value(item, depth + 1));
        }
        return result;
      }
      case 'ObjectExpression': {
        const result: Record<string, unknown> = Object.create(null);
        owned.add(result);
        for (const entry of n.properties) {
          if (
            entry.type !== 'Property' ||
            entry.computed ||
            entry.method ||
            entry.kind !== 'init' ||
            entry.shorthand
          )
            fail('Unsupported object property');
          const key =
            entry.key.type === 'Identifier'
              ? entry.key.name
              : entry.key.type === 'Literal'
                ? String(entry.key.value)
                : fail('Invalid object key');
          if (forbidden.has(key) || Object.hasOwn(result, key))
            fail('Unsafe or duplicate property');
          result[key] = value(entry.value as Expression, depth + 1);
        }
        return result;
      }
      case 'NewExpression': {
        if (n.callee.type !== 'Identifier' || n.callee.name !== 'Date' || n.arguments.length !== 1)
          fail('Only numeric Date constructors are supported');
        const arg = n.arguments[0]!;
        if (arg.type === 'SpreadElement') fail('Invalid date');
        const timestamp = value(arg, depth + 1);
        if (typeof timestamp !== 'number' || !Number.isFinite(new Date(timestamp).getTime()))
          fail('Invalid date');
        return new Date(timestamp);
      }
      case 'MemberExpression': {
        const obj = value(n.object as Expression, depth + 1);
        const key = property(n, depth);
        if (!obj || typeof obj !== 'object' || !owned.has(obj) || !Object.hasOwn(obj, key))
          fail('Unknown member reference');
        return (obj as Record<string, unknown>)[key];
      }
      default:
        return fail(`Unsupported expression: ${n.type}`);
    }
  };
  const statement = (n: Statement, depth: number): void => {
    touch(depth);
    if (n.type === 'EmptyStatement') return;
    // DWR's XSSI guard is data here, never executed. No other throw is accepted.
    if (
      n.type === 'ThrowStatement' &&
      depth === 0 &&
      n === program.body[0] &&
      n.argument.type === 'Literal' &&
      n.argument.value === 'allowScriptTagRemoting is false.'
    )
      return;
    if (n.type === 'VariableDeclaration') {
      for (const d of n.declarations) {
        if (d.id.type !== 'Identifier' || variables.has(d.id.name) || forbidden.has(d.id.name))
          fail('Invalid data declaration');
        variables.set(d.id.name, d.init ? value(d.init, depth + 1) : undefined);
      }
      return;
    }
    if (n.type !== 'ExpressionStatement') fail(`Unsupported statement: ${n.type}`);
    const e = n.expression;
    if (e.type === 'AssignmentExpression' && e.operator === '=') {
      const v = value(e.right, depth + 1);
      if (e.left.type === 'Identifier' && variables.has(e.left.name)) variables.set(e.left.name, v);
      else if (e.left.type === 'MemberExpression') {
        const obj = value(e.left.object as Expression, depth + 1);
        const key = property(e.left, depth);
        if (!obj || typeof obj !== 'object' || !owned.has(obj)) fail('Invalid assignment target');
        if (
          Array.isArray(obj) &&
          (!/^(0|[1-9]\d*)$/.test(key) || Number(key) > (options.maxNodes ?? 200_000))
        )
          fail('Invalid array index');
        (obj as Record<string, unknown>)[key] = v;
      } else fail('Invalid assignment');
      return;
    }
    if (e.type !== 'CallExpression') fail('Expected DWR callback');
    // Some DWR versions wrap data declarations in a zero-argument IIFE.
    if (
      e.callee.type === 'FunctionExpression' &&
      !e.callee.async &&
      !e.callee.generator &&
      !e.callee.id &&
      e.callee.params.length === 0 &&
      e.arguments.length === 0
    ) {
      for (const child of e.callee.body.body) statement(child, depth + 1);
      return;
    }
    const name = path(e.callee as Expression);
    const args = e.arguments.map((arg) =>
      arg.type === 'SpreadElement' ? fail('Unsupported spread') : value(arg, depth + 1),
    );
    if (
      [
        'dwr.engine.remote.handleNewScriptSession',
        'dwr.engine._remoteHandleNewScriptSession',
      ].includes(name)
    ) {
      if (args.length !== 1 || typeof args[0] !== 'string' || /[\r\n]/.test(args[0]))
        fail('Invalid script session update');
      session = args[0];
      return;
    }
    const callback = [
      'dwr.engine.remote.handleCallback',
      'dwr.engine._remoteHandleCallback',
    ].includes(name);
    const remoteError = [
      'dwr.engine.remote.handleException',
      'dwr.engine._remoteHandleException',
    ].includes(name);
    const batchError = [
      'dwr.engine.remote.handleBatchException',
      'dwr.engine._remoteHandleBatchException',
    ].includes(name);
    if (!callback && !remoteError && !batchError) fail(`Unsupported remote instruction: ${name}`);
    if (batchError) {
      // Official signature: (exception, batchId?), unlike per-call callbacks.
      if (args.length < 1 || args.length > 2) fail('Invalid batch exception arity');
      if (args.length === 2 && args[1] !== null && args[1] !== options.batchId)
        fail('Response correlation mismatch');
      exception = args[0];
      hasException = true;
      return;
    }
    if (args[0] !== options.batchId || args[1] !== (options.callId ?? '0'))
      fail('Response correlation mismatch');
    if (args.length !== 3) fail('Invalid callback arity');
    if (callback) replies.push(args[2]);
    else {
      exception = args[2];
      hasException = true;
    }
  };
  try {
    for (const node of program.body) statement(node as Statement, 0);
  } catch (cause) {
    if (cause instanceof DwrProtocolError) throw cause;
    throw new DwrProtocolError('Unable to decode response', { cause });
  }
  if (hasException) throw new DwrRemoteError(exception);
  if (replies.length !== 1) fail('Expected exactly one matching callback');
  return { value: replies[0], ...(session === undefined ? {} : { scriptSessionId: session }) };
}
