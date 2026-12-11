import ExcelJS from 'exceljs';
import fs from 'node:fs';
import readline from 'node:readline';
import { AppError } from '../core/errors.ts';
import type { DatasetColumnProfile, DatasetProfile } from '../../src/types/api.ts';

export interface ProfiledDatasetResult {
  worksheet: string;
  availableWorksheets: string[];
  rowCount: number;
  columnCount: number;
  profile: DatasetProfile;
  warnings: string[];
}

export function sniffCsvDelimiter(sampleLine: string): string {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = -1;
  for (const delim of candidates) {
    const count = sampleLine.split(delim).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

export function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

export function coerceCsvValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'na') {
    return null;
  }
  if (trimmed === 'true' || trimmed === 'false') {
    return trimmed === 'true';
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

function buildColumnProfiles(
  headers: string[],
  rows: Record<string, unknown>[],
  totalRowCount: number
): { columns: DatasetColumnProfile[]; warnings: string[] } {
  const warnings: string[] = [];
  const seen = new Map<string, number>();
  const normalizedHeaders = headers.map((h, idx) => {
    const trimmed = (h ?? '').trim();
    if (!trimmed) {
      warnings.push(`Column at position ${idx + 1} has an empty header.`);
    }
    const base = trimmed || `column_${idx + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    if (count > 1) {
      warnings.push(`Duplicate column header detected: "${base}".`);
    }
    return base;
  });

  const columns: DatasetColumnProfile[] = normalizedHeaders.map((name) => {
    let nullCount = 0;
    const distinct = new Set<string>();
    const types = new Set<string>();

    for (const row of rows) {
      const val = row[name];
      if (val === null || val === undefined || val === '') {
        nullCount++;
        continue;
      }
      distinct.add(String(val));
      if (typeof val === 'number') {
        types.add(Number.isInteger(val) ? 'integer' : 'number');
      } else if (typeof val === 'boolean') {
        types.add('boolean');
      } else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val) && !Number.isNaN(Date.parse(val))) {
        types.add('date');
      } else {
        types.add('string');
      }
    }

    let inferredType = 'string';
    if (types.size === 1) {
      inferredType = Array.from(types)[0];
    } else if (types.size === 2 && types.has('integer') && types.has('number')) {
      inferredType = 'number';
    } else if (types.size > 1) {
      inferredType = 'mixed';
      warnings.push(`Column "${name}" contains mixed value types (${Array.from(types).join(', ')}).`);
    }

    const denom = Math.max(rows.length, 1);
    return {
      name,
      inferred_type: inferredType,
      null_count: nullCount,
      null_pct: Number(((nullCount / denom) * 100).toFixed(1)),
      distinct_estimate:
        rows.length > 0 && totalRowCount > rows.length
          ? Math.round((distinct.size / rows.length) * totalRowCount)
          : distinct.size,
    };
  });

  return { columns, warnings };
}

export async function profileCsvFile(filePath: string): Promise<ProfiledDatasetResult> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let headers: string[] | null = null;
  let delimiter = ',';
  let rowCount = 0;
  const sampleRows: Record<string, unknown>[] = [];
  const SAMPLE_LIMIT = 1000;
  const PREVIEW_LIMIT = 100;

  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      if (!headers) {
        delimiter = sniffCsvDelimiter(line);
        headers = parseCsvLine(line, delimiter).map((h) => h.replace(/^\uFEFF/, '').trim());
        if (headers.length === 0 || headers.every((h) => h === '')) {
          throw new AppError({
            code: 'file.malformed',
            message: 'CSV file contains no readable header columns.',
            statusCode: 400,
          });
        }
        continue;
      }

      rowCount++;
      if (sampleRows.length < SAMPLE_LIMIT) {
        const cells = parseCsvLine(line, delimiter);
        const obj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          const key = h || `column_${idx + 1}`;
          obj[key] = cells[idx] !== undefined ? coerceCsvValue(cells[idx]) : null;
        });
        sampleRows.push(obj);
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  if (!headers) {
    throw new AppError({
      code: 'file.malformed',
      message: 'CSV file is empty.',
      statusCode: 400,
    });
  }

  const { columns, warnings } = buildColumnProfiles(headers, sampleRows, rowCount);
  return {
    worksheet: 'default',
    availableWorksheets: ['default'],
    rowCount,
    columnCount: columns.length,
    warnings,
    profile: {
      columns,
      preview_rows: sampleRows.slice(0, PREVIEW_LIMIT),
      warnings,
    },
  };
}

export async function profileJsonFile(filePath: string): Promise<ProfiledDatasetResult> {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError({
      code: 'file.malformed',
      message: 'File is not valid JSON.',
      statusCode: 400,
    });
  }

  // FR-032: support top-level arrays of records; report clarification needed for other structures
  if (!Array.isArray(parsed)) {
    throw new AppError({
      code: 'file.malformed',
      message:
        'JSON dataset must be a top-level array of record objects. Other JSON structures require flattening or clarification.',
      statusCode: 400,
    });
  }

  if (parsed.length === 0) {
    throw new AppError({
      code: 'file.malformed',
      message: 'JSON array contains no records.',
      statusCode: 400,
    });
  }

  const records: Record<string, unknown>[] = [];
  const headerSet = new Set<string>();
  for (let i = 0; i < Math.min(parsed.length, 1000); i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AppError({
        code: 'file.malformed',
        message: 'JSON dataset elements must be record objects.',
        statusCode: 400,
      });
    }
    const rec = item as Record<string, unknown>;
    Object.keys(rec).forEach((k) => headerSet.add(k));
    records.push(rec);
  }

  const headers = Array.from(headerSet);
  const { columns, warnings } = buildColumnProfiles(headers, records, parsed.length);
  return {
    worksheet: 'default',
    availableWorksheets: ['default'],
    rowCount: parsed.length,
    columnCount: columns.length,
    warnings,
    profile: {
      columns,
      preview_rows: records.slice(0, 100),
      warnings,
    },
  };
}

export async function profileXlsxFile(
  filePath: string,
  requestedWorksheet?: string
): Promise<ProfiledDatasetResult> {
  // Verify ZIP magic bytes (PK\x03\x04) and reject encrypted OLE2 compound files (D0CF11E0)
  const fd = fs.openSync(filePath, 'r');
  const head = Buffer.alloc(8);
  fs.readSync(fd, head, 0, 8, 0);
  fs.closeSync(fd);

  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new AppError({
      code: 'file.encrypted',
      message: 'Encrypted or legacy password-protected Excel files are not supported.',
      statusCode: 400,
    });
  }
  if (!(head[0] === 0x50 && head[1] === 0x4b)) {
    throw new AppError({
      code: 'file.malformed',
      message: 'File does not have a valid .xlsx workbook signature.',
      statusCode: 400,
    });
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt') || msg.includes('password')) {
      throw new AppError({
        code: 'file.encrypted',
        message: 'Encrypted Excel files are rejected.',
        statusCode: 400,
      });
    }
    throw new AppError({
      code: 'file.malformed',
      message: 'Excel workbook could not be parsed.',
      statusCode: 400,
    });
  }

  const sheetNames = workbook.worksheets.map((ws) => ws.name);
  if (sheetNames.length === 0) {
    throw new AppError({
      code: 'file.malformed',
      message: 'Excel workbook contains no worksheets.',
      statusCode: 400,
    });
  }

  // MVP single-sheet rule: use first sheet unless explicit worksheet selected (FR-031)
  const targetSheetName =
    requestedWorksheet && sheetNames.includes(requestedWorksheet)
      ? requestedWorksheet
      : sheetNames[0];
  const sheet = workbook.getWorksheet(targetSheetName)!;

  const headers: string[] = [];
  const rows: Record<string, unknown>[] = [];
  let rowCount = 0;

  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    if (headers.length === 0) {
      values.forEach((v, idx) => {
        headers.push(v !== null && v !== undefined ? String(v).trim() : `column_${idx + 1}`);
      });
      return;
    }
    rowCount++;
    if (rows.length < 1000) {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        const cellVal = values[idx];
        obj[h || `column_${idx + 1}`] =
          cellVal && typeof cellVal === 'object' && 'result' in cellVal
            ? (cellVal as { result: unknown }).result
            : cellVal ?? null;
      });
      rows.push(obj);
    }
  });

  if (headers.length === 0) {
    throw new AppError({
      code: 'file.malformed',
      message: `Worksheet "${targetSheetName}" contains no header row.`,
      statusCode: 400,
    });
  }

  const { columns, warnings } = buildColumnProfiles(headers, rows, rowCount);
  return {
    worksheet: targetSheetName,
    availableWorksheets: sheetNames,
    rowCount,
    columnCount: columns.length,
    warnings,
    profile: {
      columns,
      preview_rows: rows.slice(0, 100),
      warnings,
    },
  };
}
