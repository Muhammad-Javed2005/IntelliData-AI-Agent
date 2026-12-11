import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import ExcelJS from 'exceljs';
import type { DatabaseSync } from 'node:sqlite';
import { buildOwnerFileKey, resolveSafeStoragePath } from '../adapters/storage.ts';
import { AuditRepository } from '../audit/auditRepo.ts';
import { AppError } from '../core/errors.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import { FilesRepository } from '../files/filesRepo.ts';
import { coerceCsvValue, parseCsvLine, sniffCsvDelimiter } from '../files/profiler.ts';
import type { DatasetProfile } from '../../src/types/api.ts';
import { validateTransformPlan } from './etlValidator.ts';
import { compileExpression, evaluateAst } from './expressionParser.ts';
import type { TransformStep } from './transformIr.ts';

async function loadDatasetRows(
  filePath: string,
  fileExt: string,
  worksheet: string,
  rowCap: number
): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  const rows: Record<string, unknown>[] = [];

  if (fileExt === '.csv' || fileExt === '.tsv') {
    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    let headers: string[] | null = null;
    let delimiter = ',';
    try {
      for await (const line of rl) {
        if (!line.trim()) continue;
        if (!headers) {
          delimiter = sniffCsvDelimiter(line);
          headers = parseCsvLine(line, delimiter).map((h) => h.replace(/^\uFEFF/, '').trim());
          continue;
        }
        if (rows.length >= rowCap) {
          throw new AppError({
            code: 'etl.memory_limit',
            message: `Dataset exceeds the ETL in-memory row cap (${rowCap.toLocaleString()} rows).`,
            statusCode: 400,
          });
        }
        const cells = parseCsvLine(line, delimiter);
        const obj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          obj[h || `column_${idx + 1}`] = cells[idx] !== undefined ? coerceCsvValue(cells[idx]) : null;
        });
        rows.push(obj);
      }
    } finally {
      rl.close();
      stream.destroy();
    }
    return { headers: headers ?? [], rows };
  }

  if (fileExt === '.json') {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown[];
    if (parsed.length > rowCap) {
      throw new AppError({
        code: 'etl.memory_limit',
        message: `Dataset exceeds the ETL in-memory row cap (${rowCap.toLocaleString()} rows).`,
        statusCode: 400,
      });
    }
    const headerSet = new Set<string>();
    for (const item of parsed) {
      const rec = item as Record<string, unknown>;
      Object.keys(rec).forEach((k) => headerSet.add(k));
      rows.push({ ...rec });
    }
    return { headers: Array.from(headerSet), rows };
  }

  // .xlsx
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const sheet = wb.getWorksheet(worksheet) ?? wb.worksheets[0];
  const headers: string[] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    if (headers.length === 0) {
      values.forEach((v, idx) => {
        headers.push(v !== null && v !== undefined ? String(v).trim() : `column_${idx + 1}`);
      });
      return;
    }
    if (rows.length >= rowCap) {
      throw new AppError({
        code: 'etl.memory_limit',
        message: `Dataset exceeds the ETL in-memory row cap (${rowCap.toLocaleString()} rows).`,
        statusCode: 400,
      });
    }
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      const cellVal = values[idx];
      obj[h] =
        cellVal && typeof cellVal === 'object' && 'result' in cellVal
          ? (cellVal as { result: unknown }).result
          : cellVal ?? null;
    });
    rows.push(obj);
  });
  return { headers, rows };
}

function castValue(val: unknown, targetType: 'string' | 'number' | 'integer' | 'boolean' | 'date'): unknown {
  if (val === null || val === undefined || val === '') return null;
  switch (targetType) {
    case 'string':
      return String(val);
    case 'number': {
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    }
    case 'integer': {
      const n = Number(val);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    }
    case 'boolean':
      if (typeof val === 'boolean') return val;
      if (String(val).toLowerCase() === 'true' || val === 1 || val === '1') return true;
      if (String(val).toLowerCase() === 'false' || val === 0 || val === '0') return false;
      return Boolean(val);
    case 'date': {
      const d = new Date(String(val));
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
  }
}

export class EtlExecutor {
  private readonly db: DatabaseSync;
  private readonly filesRepo: FilesRepository;
  private readonly settingsRepo: PlatformSettingsRepository;
  private readonly auditRepo: AuditRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.filesRepo = new FilesRepository(db);
    this.settingsRepo = new PlatformSettingsRepository(db);
    this.auditRepo = new AuditRepository(db);
  }

  async executePlan(params: {
    ownerId: string;
    taskId: string;
    primaryDatasetId: string;
    rawPlan: unknown;
  }): Promise<{
    etlPlanId: string;
    etlRunId: string;
    artifactId: string;
    inputRows: number;
    outputRows: number;
    durationMs: number;
    summary: string;
  }> {
    const startMs = Date.now();
    const rowCap = this.settingsRepo.get<number>('etl_memory_row_cap', 250000);
    const retentionDays = this.settingsRepo.get<number>('retention_days_artifacts', 14);

    const ds = this.filesRepo.getDatasetForOwner(params.ownerId, params.primaryDatasetId);
    const profile = JSON.parse(ds.profile_json) as DatasetProfile;

    const validated = validateTransformPlan({
      db: this.db,
      ownerId: params.ownerId,
      primaryDatasetId: ds.id,
      primaryProfile: profile,
      rawPlan: params.rawPlan,
    });

    const planId = crypto.randomUUID();
    const planJson = JSON.stringify(validated.plan);
    const planHash = crypto.createHash('sha256').update(planJson).digest('hex');
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO etl_plans
         (id, owner_id, task_id, input_dataset_ids_json, plan_json, plan_hash, validation_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'validated', ?)`
      )
      .run(
        planId,
        params.ownerId,
        params.taskId,
        JSON.stringify(validated.inputDatasetIds),
        planJson,
        planHash,
        JSON.stringify({ output_columns: validated.outputColumns }),
        now
      );

    const primaryPath = resolveSafeStoragePath(ds.storage_key);
    const loaded = await loadDatasetRows(primaryPath, ds.file_ext, ds.worksheet, rowCap);
    const inputRows = loaded.rows.length;
    let currentRows = loaded.rows;
    let currentCols = loaded.headers.length > 0 ? loaded.headers : profile.columns.map((c) => c.name);
    const warnings: string[] = [];

    try {
      for (const step of validated.plan.steps) {
        const applied = await this.applyStep(step, currentRows, currentCols, params.ownerId, rowCap);
        currentRows = applied.rows;
        currentCols = applied.columns;
      }

      // Write to temp file first, verify, then promote atomically to result_artifacts (P8.4)
      const artifactId = crypto.randomUUID();
      const format = validated.plan.output_format;
      const storageKey = buildOwnerFileKey(params.ownerId, artifactId, `etl_output.${format}`);
      const finalPath = resolveSafeStoragePath(storageKey);
      const tempPath = `${finalPath}.tmp`;
      fs.mkdirSync(path.dirname(finalPath), { recursive: true });

      try {
        if (format === 'json') {
          fs.writeFileSync(tempPath, JSON.stringify(currentRows, null, 2), 'utf8');
        } else if (format === 'csv') {
          const lines = [currentCols.join(',')];
          for (const row of currentRows) {
            lines.push(
              currentCols
                .map((c) => {
                  const val = row[c] === null || row[c] === undefined ? '' : String(row[c]);
                  return val.includes(',') || val.includes('"') || val.includes('\n')
                    ? `"${val.replace(/"/g, '""')}"`
                    : val;
                })
                .join(',')
            );
          }
          fs.writeFileSync(tempPath, lines.join('\n'), 'utf8');
        } else {
          const wb = new ExcelJS.Workbook();
          const ws = wb.addWorksheet('Transformed');
          ws.addRow(currentCols);
          for (const row of currentRows) {
            ws.addRow(currentCols.map((c) => row[c] ?? null));
          }
          await wb.xlsx.writeFile(tempPath);
        }

        const stat = fs.statSync(tempPath);
        if (stat.size === 0) {
          throw new AppError({
            code: 'internal.error',
            message: 'ETL output file verification failed (empty output).',
            statusCode: 500,
          });
        }
        fs.renameSync(tempPath, finalPath);

        const durationMs = Date.now() - startMs;
        const expiresAt = new Date(Date.now() + retentionDays * 86400 * 1000).toISOString();
        const columnsMeta = currentCols.map((name) => ({ name, type: 'text' }));

        this.db
          .prepare(
            `INSERT INTO result_artifacts
             (id, owner_id, task_id, storage_key, format, columns_json, preview_rows_json, size_bytes, row_count, duration_ms, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            artifactId,
            params.ownerId,
            params.taskId,
            storageKey,
            format,
            JSON.stringify(columnsMeta),
            JSON.stringify(currentRows.slice(0, 100)),
            stat.size,
            currentRows.length,
            durationMs,
            expiresAt,
            now
          );

        const runId = crypto.randomUUID();
        this.db.prepare('UPDATE etl_plans SET status = ? WHERE id = ?').run('executed', planId);
        this.db
          .prepare(
            `INSERT INTO etl_runs
             (id, owner_id, plan_id, output_artifact_id, input_rows, output_rows, duration_ms, warnings_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'succeeded', ?)`
          )
          .run(
            runId,
            params.ownerId,
            planId,
            artifactId,
            inputRows,
            currentRows.length,
            durationMs,
            JSON.stringify(warnings),
            now
          );

        this.auditRepo.record({
          actorId: params.ownerId,
          action: 'etl.executed',
          resourceType: 'etl_run',
          resourceId: runId,
          outcome: 'success',
          metadata: {
            plan_id: planId,
            input_rows: inputRows,
            output_rows: currentRows.length,
            format,
          },
        });

        return {
          etlPlanId: planId,
          etlRunId: runId,
          artifactId,
          inputRows,
          outputRows: currentRows.length,
          durationMs,
          summary: `${validated.plan.summary} (${inputRows} → ${currentRows.length} rows, ${format.toUpperCase()})`,
        };
      } catch (err) {
        fs.rmSync(tempPath, { force: true });
        fs.rmSync(finalPath, { force: true });
        throw err;
      }
    } catch (err) {
      this.db.prepare('UPDATE etl_plans SET status = ? WHERE id = ?').run('failed', planId);
      this.db
        .prepare(
          `INSERT INTO etl_runs
           (id, owner_id, plan_id, output_artifact_id, input_rows, output_rows, duration_ms, warnings_json, status, created_at)
           VALUES (?, ?, ?, NULL, ?, 0, ?, ?, 'failed', ?)`
        )
        .run(
          crypto.randomUUID(),
          params.ownerId,
          planId,
          inputRows,
          Date.now() - startMs,
          JSON.stringify([err instanceof Error ? err.message : 'ETL failed']),
          now
        );
      throw err;
    }
  }

  private async applyStep(
    step: TransformStep,
    rows: Record<string, unknown>[],
    cols: string[],
    ownerId: string,
    rowCap: number
  ): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
    switch (step.op) {
      case 'select': {
        return {
          columns: step.columns,
          rows: rows.map((r) => {
            const out: Record<string, unknown> = {};
            for (const c of step.columns) out[c] = r[c] ?? null;
            return out;
          }),
        };
      }
      case 'rename': {
        const nextCols = cols.map((c) => step.mapping[c] ?? c);
        return {
          columns: nextCols,
          rows: rows.map((r) => {
            const out: Record<string, unknown> = {};
            for (const c of cols) {
              out[step.mapping[c] ?? c] = r[c];
            }
            return out;
          }),
        };
      }
      case 'cast': {
        return {
          columns: cols,
          rows: rows.map((r) => ({
            ...r,
            [step.column]: castValue(r[step.column], step.target_type),
          })),
        };
      }
      case 'fillna': {
        return {
          columns: cols,
          rows: rows.map((r) => ({
            ...r,
            [step.column]:
              r[step.column] === null || r[step.column] === undefined || r[step.column] === ''
                ? step.value
                : r[step.column],
          })),
        };
      }
      case 'filter': {
        const { ast } = compileExpression(step.expression);
        return {
          columns: cols,
          rows: rows.filter((r) => Boolean(evaluateAst(ast, r))),
        };
      }
      case 'derive': {
        const { ast } = compileExpression(step.expression);
        const nextCols = cols.includes(step.target_column) ? cols : [...cols, step.target_column];
        return {
          columns: nextCols,
          rows: rows.map((r) => ({
            ...r,
            [step.target_column]: evaluateAst(ast, r),
          })),
        };
      }
      case 'sort': {
        const sorted = [...rows].sort((a, b) => {
          for (const rule of step.by) {
            const va = a[rule.column];
            const vb = b[rule.column];
            if (va === vb) continue;
            if (va === null || va === undefined) return 1;
            if (vb === null || vb === undefined) return -1;
            const cmp =
              typeof va === 'number' && typeof vb === 'number'
                ? va - vb
                : String(va).localeCompare(String(vb));
            if (cmp !== 0) return rule.direction === 'desc' ? -cmp : cmp;
          }
          return 0;
        });
        return { columns: cols, rows: sorted };
      }
      case 'deduplicate': {
        const keys = step.subset && step.subset.length > 0 ? step.subset : cols;
        const map = new Map<string, Record<string, unknown>>();
        for (const r of rows) {
          const sig = JSON.stringify(keys.map((k) => r[k] ?? null));
          if (step.keep === 'last' || !map.has(sig)) {
            map.set(sig, r);
          }
        }
        return { columns: cols, rows: Array.from(map.values()) };
      }
      case 'group_by': {
        const groups = new Map<string, { keyVals: Record<string, unknown>; items: Record<string, unknown>[] }>();
        for (const r of rows) {
          const sig = JSON.stringify(step.keys.map((k) => r[k] ?? null));
          let g = groups.get(sig);
          if (!g) {
            const keyVals: Record<string, unknown> = {};
            for (const k of step.keys) keyVals[k] = r[k] ?? null;
            g = { keyVals, items: [] };
            groups.set(sig, g);
          }
          g.items.push(r);
        }
        const outRows: Record<string, unknown>[] = [];
        for (const g of groups.values()) {
          const row: Record<string, unknown> = { ...g.keyVals };
          for (const agg of step.aggregations) {
            if (agg.op === 'count') {
              row[agg.as] =
                agg.column === '*'
                  ? g.items.length
                  : g.items.filter((x) => x[agg.column] !== null && x[agg.column] !== undefined).length;
            } else {
              const nums = g.items
                .map((x) => Number(x[agg.column]))
                .filter((n) => Number.isFinite(n));
              if (nums.length === 0) {
                row[agg.as] = null;
              } else if (agg.op === 'sum') {
                row[agg.as] = nums.reduce((a, b) => a + b, 0);
              } else if (agg.op === 'avg') {
                row[agg.as] = nums.reduce((a, b) => a + b, 0) / nums.length;
              } else if (agg.op === 'min') {
                row[agg.as] = Math.min(...nums);
              } else if (agg.op === 'max') {
                row[agg.as] = Math.max(...nums);
              }
            }
          }
          outRows.push(row);
        }
        return {
          columns: [...step.keys, ...step.aggregations.map((a) => a.as)],
          rows: outRows,
        };
      }
      case 'join': {
        const rightDs = this.filesRepo.getDatasetForOwner(ownerId, step.right_dataset_id);
        const rightPath = resolveSafeStoragePath(rightDs.storage_key);
        const rightLoaded = await loadDatasetRows(rightPath, rightDs.file_ext, rightDs.worksheet, rowCap);
        const rightIndex = new Map<string, Record<string, unknown>[]>();
        for (const rr of rightLoaded.rows) {
          const key = String(rr[step.right_on] ?? '');
          const list = rightIndex.get(key) ?? [];
          list.push(rr);
          rightIndex.set(key, list);
        }
        const rightCols = rightLoaded.headers.filter((c) => c !== step.right_on);
        const colMapping = new Map<string, string>();
        const nextCols = [...cols];
        for (const rc of rightCols) {
          const outName = cols.includes(rc) ? `${rightDs.name}_${rc}` : rc;
          colMapping.set(rc, outName);
          nextCols.push(outName);
        }

        const outRows: Record<string, unknown>[] = [];
        for (const lr of rows) {
          const matches = rightIndex.get(String(lr[step.left_on] ?? ''));
          if (matches && matches.length > 0) {
            for (const rr of matches) {
              const merged: Record<string, unknown> = { ...lr };
              for (const [rc, outName] of colMapping.entries()) merged[outName] = rr[rc] ?? null;
              outRows.push(merged);
            }
          } else if (step.how === 'left') {
            const merged: Record<string, unknown> = { ...lr };
            for (const outName of colMapping.values()) merged[outName] = null;
            outRows.push(merged);
          }
          if (outRows.length > rowCap) {
            throw new AppError({
              code: 'etl.memory_limit',
              message: `Joined output exceeds ETL memory row cap (${rowCap.toLocaleString()} rows).`,
              statusCode: 400,
            });
          }
        }
        return { columns: nextCols, rows: outRows };
      }
      case 'limit': {
        return { columns: cols, rows: rows.slice(0, step.count) };
      }
    }
  }
}
