import { z } from 'zod';

const SafeColName = z.string().trim().min(1).max(128);

export const TransformStepSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('select'),
    description: z.string().max(300).default('Select columns'),
    columns: z.array(SafeColName).min(1).max(200),
  }),
  z.object({
    op: z.literal('rename'),
    description: z.string().max(300).default('Rename columns'),
    mapping: z.record(SafeColName, SafeColName),
  }),
  z.object({
    op: z.literal('cast'),
    description: z.string().max(300).default('Cast column type'),
    column: SafeColName,
    target_type: z.enum(['string', 'number', 'integer', 'boolean', 'date']),
  }),
  z.object({
    op: z.literal('filter'),
    description: z.string().max(300).default('Filter rows'),
    expression: z.string().min(1).max(500),
  }),
  z.object({
    op: z.literal('sort'),
    description: z.string().max(300).default('Sort rows'),
    by: z
      .array(
        z.object({
          column: SafeColName,
          direction: z.enum(['asc', 'desc']).default('asc'),
        })
      )
      .min(1)
      .max(10),
  }),
  z.object({
    op: z.literal('deduplicate'),
    description: z.string().max(300).default('Remove duplicate rows'),
    subset: z.array(SafeColName).max(50).optional(),
    keep: z.enum(['first', 'last']).default('first'),
  }),
  z.object({
    op: z.literal('fillna'),
    description: z.string().max(300).default('Fill missing values'),
    column: SafeColName,
    value: z.union([z.string(), z.number(), z.boolean()]),
  }),
  z.object({
    op: z.literal('derive'),
    description: z.string().max(300).default('Derive calculated column'),
    target_column: SafeColName,
    expression: z.string().min(1).max(500),
  }),
  z.object({
    op: z.literal('group_by'),
    description: z.string().max(300).default('Aggregate rows'),
    keys: z.array(SafeColName).max(20),
    aggregations: z
      .array(
        z.object({
          column: SafeColName,
          op: z.enum(['count', 'sum', 'avg', 'min', 'max']),
          as: SafeColName,
        })
      )
      .min(1)
      .max(30),
  }),
  z.object({
    op: z.literal('join'),
    description: z.string().max(300).default('Join dataset'),
    right_dataset_id: z.string().min(1).max(128),
    left_on: SafeColName,
    right_on: SafeColName,
    how: z.enum(['inner', 'left']).default('inner'),
  }),
  z.object({
    op: z.literal('limit'),
    description: z.string().max(300).default('Limit rows'),
    count: z.number().int().min(1).max(250000),
  }),
]);

export const TransformPlanSchema = z.object({
  summary: z.string().min(1).max(1000),
  steps: z.array(TransformStepSchema).min(1).max(30),
  output_format: z.enum(['csv', 'json', 'xlsx']).default('csv'),
});

export type TransformStep = z.infer<typeof TransformStepSchema>;
export type TransformPlan = z.infer<typeof TransformPlanSchema>;

export const ETL_PLAN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    output_format: { type: 'string', enum: ['csv', 'json', 'xlsx'] },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: {
            type: 'string',
            enum: [
              'select',
              'rename',
              'cast',
              'filter',
              'sort',
              'deduplicate',
              'fillna',
              'derive',
              'group_by',
              'join',
              'limit',
            ],
          },
          description: { type: 'string' },
        },
        required: ['op'],
      },
    },
  },
  required: ['summary', 'steps', 'output_format'],
};
