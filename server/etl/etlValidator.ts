import { AppError } from '../core/errors.ts';
import type { AppDbExecutor } from '../db/database.ts';
import { FilesRepository } from '../files/filesRepo.ts';
import type { DatasetProfile } from '../../src/types/api.ts';
import { compileExpression } from './expressionParser.ts';
import { TransformPlanSchema, type TransformPlan } from './transformIr.ts';

export interface ValidatedEtlResult {
  plan: TransformPlan;
  outputColumns: string[];
  inputDatasetIds: string[];
}

export async function validateTransformPlan(params: {
  db: AppDbExecutor;
  ownerId: string;
  primaryDatasetId: string;
  primaryProfile: DatasetProfile;
  rawPlan: unknown;
}): Promise<ValidatedEtlResult> {
  const parsed = TransformPlanSchema.safeParse(params.rawPlan);
  if (!parsed.success) {
    throw new AppError({
      code: 'etl.plan_invalid',
      message: `Invalid ETL transform plan: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
      statusCode: 400,
    });
  }

  const plan = parsed.data;
  const filesRepo = new FilesRepository(params.db);
  const inputDatasetIds = [params.primaryDatasetId];
  let columns = new Set(params.primaryProfile.columns.map((c) => c.name));

  const requireCol = (col: string, stepOp: string) => {
    if (!columns.has(col)) {
      throw new AppError({
        code: 'etl.plan_invalid',
        message: `Step "${stepOp}" references unknown column "${col}".`,
        statusCode: 400,
      });
    }
  };

  for (const step of plan.steps) {
    switch (step.op) {
      case 'select': {
        for (const col of step.columns) requireCol(col, 'select');
        columns = new Set(step.columns);
        break;
      }
      case 'rename': {
        const next = new Set<string>();
        for (const existing of columns) {
          const renamed = step.mapping[existing];
          next.add(renamed ?? existing);
        }
        for (const oldName of Object.keys(step.mapping)) {
          requireCol(oldName, 'rename');
        }
        columns = next;
        break;
      }
      case 'cast': {
        requireCol(step.column, 'cast');
        break;
      }
      case 'fillna': {
        requireCol(step.column, 'fillna');
        break;
      }
      case 'filter': {
        const compiled = compileExpression(step.expression);
        for (const col of compiled.referencedColumns) requireCol(col, 'filter');
        break;
      }
      case 'derive': {
        const compiled = compileExpression(step.expression);
        for (const col of compiled.referencedColumns) requireCol(col, 'derive');
        columns.add(step.target_column);
        break;
      }
      case 'sort': {
        for (const item of step.by) requireCol(item.column, 'sort');
        break;
      }
      case 'deduplicate': {
        if (step.subset) {
          for (const col of step.subset) requireCol(col, 'deduplicate');
        }
        break;
      }
      case 'group_by': {
        for (const k of step.keys) requireCol(k, 'group_by');
        for (const agg of step.aggregations) {
          if (agg.op !== 'count' || agg.column !== '*') {
            requireCol(agg.column, 'group_by');
          }
        }
        columns = new Set([
          ...step.keys,
          ...step.aggregations.map((a) => a.as),
        ]);
        break;
      }
      case 'join': {
        requireCol(step.left_on, 'join');
        const rightDs = await filesRepo.getDatasetForOwner(params.ownerId, step.right_dataset_id);
        const rightProf = JSON.parse(rightDs.profile_json) as DatasetProfile;
        const rightCols = new Set(rightProf.columns.map((c) => c.name));
        if (!rightCols.has(step.right_on)) {
          throw new AppError({
            code: 'etl.plan_invalid',
            message: `Join step references unknown right column "${step.right_on}".`,
            statusCode: 400,
          });
        }
        if (!inputDatasetIds.includes(rightDs.id)) {
          inputDatasetIds.push(rightDs.id);
        }
        for (const rc of rightCols) {
          if (!columns.has(rc)) columns.add(rc);
          else if (rc !== step.right_on) columns.add(`${rightDs.name}_${rc}`);
        }
        break;
      }
      case 'limit': {
        break;
      }
    }
  }

  return {
    plan,
    outputColumns: Array.from(columns),
    inputDatasetIds,
  };
}
