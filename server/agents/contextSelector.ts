import { maskPreviewRows } from '../files/masking.ts';
import type { DatasetProfile, SchemaObject } from '../../src/types/api.ts';

export interface SelectedSchemaContext {
  selectedObjects: SchemaObject[];
  omittedCount: number;
  text: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

function tokenizePrompt(prompt: string): string[] {
  return prompt
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
}

export function selectSchemaContext(
  objects: SchemaObject[],
  userPrompt: string,
  maxObjects = 25,
  maxCharBudget = 12000
): SelectedSchemaContext {
  if (objects.length === 0) {
    return { selectedObjects: [], omittedCount: 0, text: 'No tables or views discovered.' };
  }

  const tokens = tokenizePrompt(userPrompt);
  const scored = objects.map((obj) => {
    let score = 0;
    const tblLower = obj.name.toLowerCase();
    for (const tok of tokens) {
      if (tblLower === tok) score += 10;
      else if (tblLower.includes(tok)) score += 5;
      for (const col of obj.columns) {
        const cLower = col.name.toLowerCase();
        if (cLower === tok) score += 4;
        else if (cLower.includes(tok)) score += 2;
      }
    }
    return { obj, score };
  });

  scored.sort((a, b) => b.score - a.score || a.obj.name.localeCompare(b.obj.name));

  const pickedNames = new Set<string>();
  const picked: SchemaObject[] = [];

  for (const item of scored) {
    if (picked.length >= maxObjects) break;
    if (!pickedNames.has(item.obj.name)) {
      pickedNames.add(item.obj.name);
      picked.push(item.obj);
    }
    // Include FK neighbors for top-matched tables so joins remain complete
    if (item.score > 0) {
      for (const col of item.obj.columns) {
        if (col.references_table && picked.length < maxObjects && !pickedNames.has(col.references_table)) {
          const neighbor = objects.find(
            (o) => o.name.toLowerCase() === col.references_table!.toLowerCase()
          );
          if (neighbor) {
            pickedNames.add(neighbor.name);
            picked.push(neighbor);
          }
        }
      }
    }
  }

  const lines: string[] = [];
  let charCount = 0;
  const finalPicked: SchemaObject[] = [];

  for (const obj of picked) {
    const colList = obj.columns
      .slice(0, 40)
      .map((c) => {
        const flags = [
          c.is_primary_key ? 'PK' : '',
          c.is_foreign_key && c.references_table ? `FK->${c.references_table}` : '',
          c.nullable ? 'NULL' : 'NOT NULL',
        ]
          .filter(Boolean)
          .join(' ');
        return `${c.name}:${c.data_type}${flags ? `(${flags})` : ''}`;
      })
      .join(', ');
    const line = `- ${obj.schema_name}.${obj.name} [${obj.object_type}${
      obj.row_estimate !== undefined ? `, ~${obj.row_estimate} rows` : ''
    }]: ${colList}`;

    if (charCount + line.length > maxCharBudget && finalPicked.length > 0) {
      break;
    }
    lines.push(line);
    charCount += line.length + 1;
    finalPicked.push(obj);
  }

  return {
    selectedObjects: finalPicked,
    omittedCount: Math.max(0, objects.length - finalPicked.length),
    text: lines.join('\n'),
  };
}

export function selectDatasetContext(params: {
  datasetName: string;
  worksheet: string;
  rowCount: number;
  profile: DatasetProfile;
  maxPreviewRows?: number;
}): string {
  const maxRows = params.maxPreviewRows ?? 5;
  const maskedPreview = maskPreviewRows(params.profile.preview_rows ?? [], maxRows);

  const colsDesc = params.profile.columns
    .slice(0, 60)
    .map((c) => `- ${c.name}: ${c.inferred_type} (nulls: ${c.null_pct}%, distinct~: ${c.distinct_estimate})`)
    .join('\n');

  const warningsDesc =
    params.profile.warnings.length > 0
      ? `\nWarnings: ${params.profile.warnings.join('; ')}`
      : '';

  return [
    `Dataset: ${params.datasetName} (worksheet: ${params.worksheet}, rows: ${params.rowCount})`,
    `Columns:\n${colsDesc}`,
    `Masked Sample Rows (${maskedPreview.length}):\n${JSON.stringify(maskedPreview)}`,
    warningsDesc,
  ]
    .filter(Boolean)
    .join('\n');
}

export function trimConversationHistory(
  turns: ConversationTurn[],
  runningSummary = '',
  maxRecentTurns = 8,
  maxCharBudget = 6000
): { summary: string; recentTurns: ConversationTurn[] } {
  const sliced = turns.slice(-maxRecentTurns);
  const kept: ConversationTurn[] = [];
  let used = runningSummary.length;

  for (let i = sliced.length - 1; i >= 0; i--) {
    const turn = sliced[i];
    if (used + turn.content.length > maxCharBudget && kept.length > 0) {
      break;
    }
    kept.unshift({
      role: turn.role,
      content: turn.content.slice(0, 1500),
    });
    used += turn.content.length;
  }

  return {
    summary: runningSummary.slice(0, 1500),
    recentTurns: kept,
  };
}
