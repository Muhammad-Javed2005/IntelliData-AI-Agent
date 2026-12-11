import crypto from 'node:crypto';
import pkg from 'node-sql-parser';
import { AppError } from '../core/errors.ts';
import type { DbEngineType, SchemaObject } from '../../src/types/api.ts';

const { Parser } = pkg;

export type AllowedStatementType = 'select' | 'insert' | 'update' | 'delete';

export interface SqlValidationResult {
  valid: true;
  statementType: AllowedStatementType;
  normalizedSql: string;
  sqlHash: string;
  targetObjects: string[];
  riskLevel: 'low' | 'medium' | 'high';
  estimatedCountSql: string | null;
  limitApplied: number | null;
}

const DIALECT_MAP: Record<DbEngineType, string> = {
  postgresql: 'Postgresql',
  mysql: 'MySQL',
  mssql: 'TransactSQL',
  sqlite: 'Sqlite',
};

const DANGEROUS_FUNCTIONS = new Set([
  'sleep',
  'pg_sleep',
  'benchmark',
  'waitfor',
  'load_file',
  'xp_cmdshell',
  'dblink',
  'dblink_exec',
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_stat_file',
  'lo_import',
  'lo_export',
  'randomblob',
  'load_extension',
  'fts3_tokenizer',
  'edit',
]);

const FORBIDDEN_KEYWORDS_REGEX = /\b(CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|REPLACE|MERGE|CALL|EXEC|EXECUTE|INTO\s+OUTFILE|INTO\s+DUMPFILE|LOAD\s+DATA|COPY)\b/i;

/**
 * Quote-aware SQL comment stripper so comment-hidden DDL/multi-statements cannot evade parsing.
 */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        while (i < sql.length && sql[i] !== '\n') i++;
        out += ' ';
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
        i += 2;
        out += ' ';
        continue;
      }
      if (ch === '#') {
        while (i < sql.length && sql[i] !== '\n') i++;
        out += ' ';
        continue;
      }
    }

    if (ch === "'" && !inDouble) {
      if (inSingle && next === "'") {
        out += "''";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    }

    out += ch;
    i++;
  }

  return out.replace(/;+\s*$/, '').trim();
}

function walkAstForSafety(node: unknown, ctes: Set<string>, selectAliases: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAstForSafety(item, ctes, selectAliases);
    return;
  }

  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj.with)) {
    for (const w of obj.with as Array<{ name?: { value?: string } }>) {
      if (w?.name?.value) ctes.add(w.name.value.toLowerCase());
    }
  }

  if (Array.isArray(obj.columns)) {
    for (const col of obj.columns as Array<{ as?: string }>) {
      if (typeof col?.as === 'string' && col.as.length > 0) {
        selectAliases.add(col.as.toLowerCase());
      }
    }
  }

  // Check function calls against denylist
  if (obj.type === 'function' && obj.name) {
    let fnName = '';
    if (typeof obj.name === 'string') {
      fnName = obj.name;
    } else if (typeof obj.name === 'object' && obj.name !== null) {
      const nameArr = (obj.name as { name?: Array<{ value?: string }> }).name;
      if (Array.isArray(nameArr)) {
        fnName = nameArr.map((n) => n.value ?? '').join('.');
      }
    }
    const baseFn = fnName.split('.').pop()?.toLowerCase() ?? '';
    if (DANGEROUS_FUNCTIONS.has(baseFn)) {
      throw new AppError({
        code: 'sql.operation_not_permitted',
        message: `Function "${fnName}" is prohibited by SQL security policy.`,
        statusCode: 403,
      });
    }
  }

  // Disallow SELECT ... INTO (file/table creation)
  if (obj.into && typeof obj.into === 'object' && (obj.into as { position?: unknown }).position) {
    throw new AppError({
      code: 'sql.operation_not_permitted',
      message: 'SELECT INTO clauses are prohibited.',
      statusCode: 403,
    });
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      walkAstForSafety(val, ctes, selectAliases);
    }
  }
}

export function validateSqlAgainstSchema(params: {
  sql: string;
  dialect: DbEngineType;
  schemaObjects: SchemaObject[];
  sqlWritesEnabled: boolean;
  defaultRowLimit: number;
  maxRowLimit: number;
}): SqlValidationResult {
  const cleaned = stripSqlComments(params.sql);
  if (!cleaned) {
    throw new AppError({
      code: 'sql.validation_failed',
      message: 'SQL statement cannot be empty.',
      statusCode: 400,
    });
  }

  if (FORBIDDEN_KEYWORDS_REGEX.test(cleaned)) {
    // Verify it's not merely inside a string literal by checking AST too, or fail closed if keyword outside quotes
    const outsideStrings = cleaned.replace(/'(?:''|[^'])*'/g, "''").replace(/"(?:""|[^"])*"/g, '""');
    if (FORBIDDEN_KEYWORDS_REGEX.test(outsideStrings)) {
      throw new AppError({
        code: 'sql.operation_not_permitted',
        message: 'DDL, administrative, and file-system SQL commands are prohibited.',
        statusCode: 403,
      });
    }
  }

  const parser = new Parser();
  const parserDialect = DIALECT_MAP[params.dialect];

  let parsedAst: unknown;
  try {
    parsedAst = parser.astify(cleaned, { database: parserDialect });
  } catch (err) {
    throw new AppError({
      code: 'sql.validation_failed',
      message: `SQL syntax could not be parsed for dialect ${params.dialect}: ${
        err instanceof Error ? err.message : 'syntax error'
      }`,
      statusCode: 400,
    });
  }

  const astList = Array.isArray(parsedAst) ? parsedAst : [parsedAst];
  if (astList.length !== 1 || !astList[0]) {
    throw new AppError({
      code: 'sql.multiple_statements',
      message: 'Only a single SQL statement is permitted per execution.',
      statusCode: 400,
    });
  }

  const ast = astList[0] as Record<string, unknown>;
  const stmtType = String(ast.type ?? '').toLowerCase();

  if (stmtType !== 'select' && stmtType !== 'insert' && stmtType !== 'update' && stmtType !== 'delete') {
    throw new AppError({
      code: 'sql.operation_not_permitted',
      message: `Statement type "${stmtType || 'unknown'}" is not permitted.`,
      statusCode: 403,
    });
  }

  const isWrite = stmtType === 'insert' || stmtType === 'update' || stmtType === 'delete';
  if (isWrite && !params.sqlWritesEnabled) {
    throw new AppError({
      code: 'sql.operation_not_permitted',
      message: 'Database write operations are disabled by platform policy (read-only mode).',
      statusCode: 403,
    });
  }

  if ((stmtType === 'update' || stmtType === 'delete') && !ast.where) {
    throw new AppError({
      code: 'sql.validation_failed',
      message: `${stmtType.toUpperCase()} statements must include an explicit WHERE clause.`,
      statusCode: 400,
    });
  }

  const ctes = new Set<string>();
  const selectAliases = new Set<string>();
  walkAstForSafety(ast, ctes, selectAliases);

  // Verify all referenced tables exist in latest schema snapshot
  const schemaTableMap = new Map<string, SchemaObject>();
  for (const obj of params.schemaObjects) {
    schemaTableMap.set(obj.name.toLowerCase(), obj);
    schemaTableMap.set(`${obj.schema_name.toLowerCase()}.${obj.name.toLowerCase()}`, obj);
  }

  const tableListRaw = parser.tableList(cleaned, { database: parserDialect });
  const targetObjects: string[] = [];
  const referencedSchemasTables: SchemaObject[] = [];

  for (const entry of tableListRaw) {
    // Format from node-sql-parser: "<op>::<db>::<table>"
    const parts = entry.split('::');
    const schemaPart = parts[1] && parts[1] !== 'null' ? parts[1].toLowerCase() : '';
    const tblPart = (parts[2] ?? '').toLowerCase();
    if (!tblPart || ctes.has(tblPart)) continue;

    if (
      schemaPart === 'pg_catalog' ||
      schemaPart === 'information_schema' ||
      schemaPart === 'mysql' ||
      tblPart.startsWith('sqlite_')
    ) {
      throw new AppError({
        code: 'sql.operation_not_permitted',
        message: 'Access to internal system catalog tables is prohibited.',
        statusCode: 403,
      });
    }

    const qualifiedKey = schemaPart ? `${schemaPart}.${tblPart}` : tblPart;
    const matched = schemaTableMap.get(qualifiedKey) ?? schemaTableMap.get(tblPart);
    if (!matched) {
      throw new AppError({
        code: 'sql.validation_failed',
        message: `Referenced table or view "${schemaPart ? `${schemaPart}.${tblPart}` : tblPart}" does not exist in the schema snapshot.`,
        statusCode: 400,
      });
    }
    if (!targetObjects.includes(matched.name)) {
      targetObjects.push(matched.name);
      referencedSchemasTables.push(matched);
    }
  }

  if (targetObjects.length === 0 && stmtType === 'select') {
    // Reject tableless selects or allow? Wait: FR-055 allows grounded queries against schema objects.
    // Let's check columnList only if tables exist.
  }

  // Verify explicit column references against referenced tables
  if (referencedSchemasTables.length > 0) {
    const validCols = new Set<string>();
    for (const tbl of referencedSchemasTables) {
      for (const c of tbl.columns) validCols.add(c.name.toLowerCase());
    }
    const colListRaw = parser.columnList(cleaned, { database: parserDialect });
    for (const entry of colListRaw) {
      const parts = entry.split('::');
      const colName = (parts[2] ?? '').toLowerCase();
      if (!colName || colName === '(.*)' || colName === '*' || selectAliases.has(colName)) continue;

      // If table prefix given (not null), verify against that table's columns if possible
      const tblPrefix = parts[1] && parts[1] !== 'null' ? parts[1].toLowerCase() : '';
      if (tblPrefix && !ctes.has(tblPrefix)) {
        const matchedTbl = schemaTableMap.get(tblPrefix);
        if (matchedTbl) {
          const tblCols = new Set(matchedTbl.columns.map((c) => c.name.toLowerCase()));
          if (!tblCols.has(colName)) {
            throw new AppError({
              code: 'sql.validation_failed',
              message: `Column "${colName}" does not exist on "${matchedTbl.name}".`,
              statusCode: 400,
            });
          }
          continue;
        }
      }

      if (!validCols.has(colName)) {
        throw new AppError({
          code: 'sql.validation_failed',
          message: `Column "${colName}" does not exist in referenced schema tables.`,
          statusCode: 400,
        });
      }
    }
  }

  // Enforce / inject LIMIT on SELECT
  let limitApplied: number | null = null;
  if (stmtType === 'select') {
    const limitObj = ast.limit as { value?: Array<{ value?: number }>; seperator?: string } | null;
    if (!limitObj || !Array.isArray(limitObj.value) || limitObj.value.length === 0) {
      limitApplied = params.defaultRowLimit;
      ast.limit = {
        seperator: '',
        value: [{ type: 'number', value: params.defaultRowLimit }],
      };
    } else {
      const requested = Number(limitObj.value[0]?.value ?? params.defaultRowLimit);
      const bounded = Math.min(Math.max(1, Number.isFinite(requested) ? requested : params.defaultRowLimit), params.maxRowLimit);
      limitApplied = bounded;
      limitObj.value[0].value = bounded;
    }
  }

  const normalizedSql = parser.sqlify(ast as never, { database: parserDialect });
  const sqlHash = crypto.createHash('sha256').update(normalizedSql).digest('hex');

  let estimatedCountSql: string | null = null;
  if ((stmtType === 'update' || stmtType === 'delete') && ast.where) {
    try {
      const tblArr = (ast.table ?? ast.from) as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(tblArr) && tblArr.length > 0) {
        const countAst = {
          type: 'select',
          columns: [
            {
              expr: {
                type: 'aggr_func',
                name: 'COUNT',
                args: { expr: { type: 'star', value: '*' } },
              },
              as: 'affected_estimate',
            },
          ],
          from: tblArr,
          where: ast.where,
        };
        estimatedCountSql = parser.sqlify(countAst as never, { database: parserDialect });
      }
    } catch {
      estimatedCountSql = null;
    }
  }

  const riskLevel: 'low' | 'medium' | 'high' =
    stmtType === 'select' ? 'low' : stmtType === 'insert' ? 'medium' : 'high';

  return {
    valid: true,
    statementType: stmtType,
    normalizedSql,
    sqlHash,
    targetObjects,
    riskLevel,
    estimatedCountSql,
    limitApplied,
  };
}
