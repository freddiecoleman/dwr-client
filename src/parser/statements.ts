import type { CallExpression, Expression, Statement } from 'estree';
import { type Budget, fail } from '../protocol.js';
import type { DataReader } from './data-reader.js';
import type { ReplyBuilder } from './reply-builder.js';

export class StatementReader {
  constructor(
    private readonly budget: Budget,
    private readonly reply: ReplyBuilder,
  ) {}
  read(statements: readonly Statement[], data: DataReader, depth = 0): void {
    for (const [index, statement] of statements.entries()) {
      this.budget.visit(depth);
      if (statement.type === 'EmptyStatement') continue;
      if (
        index === 0 &&
        depth === 0 &&
        statement.type === 'ThrowStatement' &&
        statement.argument.type === 'Literal' &&
        statement.argument.value === 'allowScriptTagRemoting is false.'
      )
        continue;
      this.statement(statement, data, depth);
    }
  }
  private statement(statement: Statement, data: DataReader, depth: number): void {
    if (statement.type === 'VariableDeclaration') {
      this.reply.assertDataAllowed();
      for (const entry of statement.declarations) {
        if (entry.id.type !== 'Identifier') fail('Destructuring declarations are unsupported');
        data.declare(entry.id.name, entry.init, depth + 1);
      }
      return;
    }
    if (statement.type !== 'ExpressionStatement') fail(`Unsupported statement: ${statement.type}`);
    const expression = statement.expression;
    if (expression.type === 'AssignmentExpression' && expression.operator === '=') {
      this.reply.assertDataAllowed();
      data.assign(expression.left, expression.right, depth);
      return;
    }
    if (expression.type !== 'CallExpression') fail('Expected DWR callback');
    this.call(expression, data, depth);
  }
  private call(call: CallExpression, data: DataReader, depth: number): void {
    const callee = call.callee;
    if (
      callee.type === 'FunctionExpression' &&
      !callee.async &&
      !callee.generator &&
      !callee.id &&
      callee.params.length === 0 &&
      call.arguments.length === 0
    ) {
      this.read(callee.body.body, data.scope(), depth + 1);
      return;
    }
    const name = this.path(callee as Expression, depth + 1);
    const args = call.arguments.map((arg) =>
      arg.type === 'SpreadElement' ? fail('Spreads are unsupported') : data.read(arg, depth + 1),
    );
    this.reply.accept(name, args);
  }
  private path(node: Expression, depth: number): string {
    this.budget.visit(depth);
    if (node.type === 'Identifier') return node.name;
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.property.type === 'Identifier' &&
      node.object.type !== 'Super'
    )
      return `${this.path(node.object, depth + 1)}.${node.property.name}`;
    return fail('Expected a literal DWR handler path');
  }
}
