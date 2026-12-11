import { AppError } from '../core/errors.ts';

type TokenType = 'num' | 'str' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma';

interface Token {
  type: TokenType;
  value: string;
}

export type ExprNode =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: '!' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'call'; fn: string; args: ExprNode[] };

const ALLOWED_FUNCTIONS = new Set([
  'lower',
  'upper',
  'trim',
  'len',
  'round',
  'abs',
  'coalesce',
  'concat',
  'contains',
]);

const FORBIDDEN_IDENTIFIERS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'process',
  'global',
  'globalthis',
  'require',
  'eval',
  'function',
  'window',
  'document',
]);

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Reject bracket property indexing, semicolons, backticks, template literals, braces
    if (ch === '[' || ch === ']' || ch === '{' || ch === '}' || ch === ';' || ch === '`' || ch === '$') {
      throw new AppError({
        code: 'etl.plan_invalid',
        message: `Prohibited syntax "${ch}" in ETL expression.`,
        statusCode: 400,
      });
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let str = '';
      let closed = false;
      while (i < expr.length) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          str += expr[i + 1];
          i += 2;
          continue;
        }
        if (expr[i] === quote) {
          closed = true;
          i++;
          break;
        }
        str += expr[i];
        i++;
      }
      if (!closed) {
        throw new AppError({
          code: 'etl.plan_invalid',
          message: 'Unterminated string literal in ETL expression.',
          statusCode: 400,
        });
      }
      tokens.push({ type: 'str', value: str });
      continue;
    }

    // Multi-char operators
    const three = expr.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      tokens.push({ type: 'op', value: three.slice(0, 2) });
      i += 3;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // Single-char operators (note: single '=' rejected to block assignment)
    if ('+-*/%><!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    // Numbers
    if (/\d/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[\d.]/.test(expr[i])) {
        numStr += expr[i];
        i++;
      }
      if (Number.isNaN(Number(numStr))) {
        throw new AppError({
          code: 'etl.plan_invalid',
          message: `Invalid number "${numStr}" in ETL expression.`,
          statusCode: 400,
        });
      }
      tokens.push({ type: 'num', value: numStr });
      continue;
    }

    // Identifiers (reject dot-notation property traversal!)
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) {
        id += expr[i];
        i++;
      }
      if (expr[i] === '.') {
        throw new AppError({
          code: 'etl.plan_invalid',
          message: 'Property traversal (dot notation) is prohibited in ETL expressions.',
          statusCode: 400,
        });
      }
      if (FORBIDDEN_IDENTIFIERS.has(id.toLowerCase())) {
        throw new AppError({
          code: 'etl.plan_invalid',
          message: `Identifier "${id}" is prohibited in ETL expressions.`,
          statusCode: 400,
        });
      }
      const upper = id.toUpperCase();
      if (upper === 'AND') {
        tokens.push({ type: 'op', value: '&&' });
      } else if (upper === 'OR') {
        tokens.push({ type: 'op', value: '||' });
      } else if (upper === 'NOT') {
        tokens.push({ type: 'op', value: '!' });
      } else {
        tokens.push({ type: 'ident', value: id });
      }
      continue;
    }

    throw new AppError({
      code: 'etl.plan_invalid',
      message: `Unexpected token "${ch}" in ETL expression.`,
      statusCode: 400,
    });
  }

  return tokens;
}

export function compileExpression(expr: string): { ast: ExprNode; referencedColumns: string[] } {
  const tokens = tokenize(expr);
  let pos = 0;
  const referencedColumns = new Set<string>();

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): ExprNode {
    let left = parseAnd();
    while (peek()?.type === 'op' && peek()?.value === '||') {
      consume();
      left = { kind: 'binary', op: '||', left, right: parseAnd() };
    }
    return left;
  }

  function parseAnd(): ExprNode {
    let left = parseEq();
    while (peek()?.type === 'op' && peek()?.value === '&&') {
      consume();
      left = { kind: 'binary', op: '&&', left, right: parseEq() };
    }
    return left;
  }

  function parseEq(): ExprNode {
    let left = parseRel();
    while (peek()?.type === 'op' && (peek()?.value === '==' || peek()?.value === '!=')) {
      const op = consume().value;
      left = { kind: 'binary', op, left, right: parseRel() };
    }
    return left;
  }

  function parseRel(): ExprNode {
    let left = parseAdd();
    while (
      peek()?.type === 'op' &&
      (peek()?.value === '>' || peek()?.value === '>=' || peek()?.value === '<' || peek()?.value === '<=')
    ) {
      const op = consume().value;
      left = { kind: 'binary', op, left, right: parseAdd() };
    }
    return left;
  }

  function parseAdd(): ExprNode {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = consume().value;
      left = { kind: 'binary', op, left, right: parseMul() };
    }
    return left;
  }

  function parseMul(): ExprNode {
    let left = parseUnary();
    while (
      peek()?.type === 'op' &&
      (peek()?.value === '*' || peek()?.value === '/' || peek()?.value === '%')
    ) {
      const op = consume().value;
      left = { kind: 'binary', op, left, right: parseUnary() };
    }
    return left;
  }

  function parseUnary(): ExprNode {
    if (peek()?.type === 'op' && (peek()?.value === '!' || peek()?.value === '-')) {
      const op = consume().value as '!' | '-';
      return { kind: 'unary', op, arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const tok = peek();
    if (!tok) {
      throw new AppError({
        code: 'etl.plan_invalid',
        message: 'Unexpected end of ETL expression.',
        statusCode: 400,
      });
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseOr();
      if (peek()?.type !== 'rparen') {
        throw new AppError({
          code: 'etl.plan_invalid',
          message: 'Mismatched parentheses in ETL expression.',
          statusCode: 400,
        });
      }
      consume();
      return inner;
    }

    if (tok.type === 'num') {
      consume();
      return { kind: 'literal', value: Number(tok.value) };
    }

    if (tok.type === 'str') {
      consume();
      return { kind: 'literal', value: tok.value };
    }

    if (tok.type === 'ident') {
      consume();
      const lower = tok.value.toLowerCase();
      if (lower === 'true') return { kind: 'literal', value: true };
      if (lower === 'false') return { kind: 'literal', value: false };
      if (lower === 'null') return { kind: 'literal', value: null };

      if (peek()?.type === 'lparen') {
        if (!ALLOWED_FUNCTIONS.has(lower)) {
          throw new AppError({
            code: 'etl.plan_invalid',
            message: `Function "${tok.value}" is not in the safe ETL allowlist.`,
            statusCode: 400,
          });
        }
        consume();
        const args: ExprNode[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseOr());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseOr());
          }
        }
        if (peek()?.type !== 'rparen') {
          throw new AppError({
            code: 'etl.plan_invalid',
            message: `Expected closing parenthesis for ${tok.value}(...).`,
            statusCode: 400,
          });
        }
        consume();
        return { kind: 'call', fn: lower, args };
      }

      referencedColumns.add(tok.value);
      return { kind: 'ident', name: tok.value };
    }

    throw new AppError({
      code: 'etl.plan_invalid',
      message: `Unexpected token "${tok.value}" in ETL expression.`,
      statusCode: 400,
    });
  }

  const ast = parseOr();
  if (pos < tokens.length) {
    throw new AppError({
      code: 'etl.plan_invalid',
      message: `Unexpected trailing token "${tokens[pos].value}" in ETL expression.`,
      statusCode: 400,
    });
  }

  return { ast, referencedColumns: Array.from(referencedColumns) };
}

export function evaluateAst(node: ExprNode, row: Record<string, unknown>): unknown {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'ident':
      return Object.hasOwn(row, node.name) ? row[node.name] : null;
    case 'unary': {
      const v = evaluateAst(node.arg, row);
      if (node.op === '!') return !v;
      return -Number(v ?? 0);
    }
    case 'binary': {
      if (node.op === '&&') return Boolean(evaluateAst(node.left, row) && evaluateAst(node.right, row));
      if (node.op === '||') return Boolean(evaluateAst(node.left, row) || evaluateAst(node.right, row));
      const l = evaluateAst(node.left, row);
      const r = evaluateAst(node.right, row);
      switch (node.op) {
        case '+':
          return typeof l === 'string' || typeof r === 'string'
            ? `${l ?? ''}${r ?? ''}`
            : Number(l ?? 0) + Number(r ?? 0);
        case '-':
          return Number(l ?? 0) - Number(r ?? 0);
        case '*':
          return Number(l ?? 0) * Number(r ?? 0);
        case '/': {
          const denom = Number(r ?? 0);
          return denom === 0 ? null : Number(l ?? 0) / denom;
        }
        case '%': {
          const denom = Number(r ?? 0);
          return denom === 0 ? null : Number(l ?? 0) % denom;
        }
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        case '>':
          return Number(l) > Number(r);
        case '>=':
          return Number(l) >= Number(r);
        case '<':
          return Number(l) < Number(r);
        case '<=':
          return Number(l) <= Number(r);
        default:
          return null;
      }
    }
    case 'call': {
      const vals = node.args.map((a) => evaluateAst(a, row));
      switch (node.fn) {
        case 'lower':
          return vals[0] === null || vals[0] === undefined ? null : String(vals[0]).toLowerCase();
        case 'upper':
          return vals[0] === null || vals[0] === undefined ? null : String(vals[0]).toUpperCase();
        case 'trim':
          return vals[0] === null || vals[0] === undefined ? null : String(vals[0]).trim();
        case 'len':
          return vals[0] === null || vals[0] === undefined ? 0 : String(vals[0]).length;
        case 'round': {
          const n = Number(vals[0]);
          const decimals = vals[1] !== undefined ? Math.min(8, Math.max(0, Number(vals[1]))) : 0;
          if (!Number.isFinite(n)) return null;
          const factor = 10 ** decimals;
          return Math.round(n * factor) / factor;
        }
        case 'abs': {
          const n = Number(vals[0]);
          return Number.isFinite(n) ? Math.abs(n) : null;
        }
        case 'coalesce':
          return vals.find((v) => v !== null && v !== undefined && v !== '') ?? null;
        case 'concat':
          return vals.map((v) => (v === null || v === undefined ? '' : String(v))).join('');
        case 'contains':
          if (vals[0] === null || vals[0] === undefined || vals[1] === null || vals[1] === undefined) {
            return false;
          }
          return String(vals[0]).toLowerCase().includes(String(vals[1]).toLowerCase());
        default:
          return null;
      }
    }
  }
}
