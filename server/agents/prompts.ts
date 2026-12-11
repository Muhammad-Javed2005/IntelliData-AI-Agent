import { z } from 'zod';

export const PROMPT_VERSIONS = {
  router: 'router@1.0.0',
  sqlGenerator: 'sql_generator@1.0.0',
  etlPlanner: 'etl_planner@1.0.0',
  schemaHelper: 'schema_helper@1.0.0',
  reviewer: 'output_reviewer@1.0.0',
  summariser: 'conversation_summariser@1.0.0',
} as const;

export const RouterOutputSchema = z.object({
  intent: z.enum(['sql', 'etl', 'schema_help', 'clarify', 'unsupported']),
  reasoning: z.string().min(1).max(1000),
  confidence: z.number().min(0).max(1),
  clarification_question: z.string().max(600).optional(),
  clarification_options: z.array(z.string().max(160)).max(5).optional(),
});
export type RouterOutput = z.infer<typeof RouterOutputSchema>;

export const ROUTER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: ['sql', 'etl', 'schema_help', 'clarify', 'unsupported'] },
    reasoning: { type: 'string' },
    confidence: { type: 'number' },
    clarification_question: { type: 'string' },
    clarification_options: { type: 'array', items: { type: 'string' } },
  },
  required: ['intent', 'reasoning', 'confidence'],
};

export const SqlDraftOutputSchema = z.object({
  sql_text: z.string().min(1).max(20000),
  explanation: z.string().min(1).max(2000),
  target_objects: z.array(z.string().max(200)).max(50),
  estimated_risk: z.enum(['low', 'medium', 'high']),
});
export type SqlDraftOutput = z.infer<typeof SqlDraftOutputSchema>;

export const SQL_DRAFT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    sql_text: { type: 'string' },
    explanation: { type: 'string' },
    target_objects: { type: 'array', items: { type: 'string' } },
    estimated_risk: { type: 'string', enum: ['low', 'medium', 'high'] },
  },
  required: ['sql_text', 'explanation', 'target_objects', 'estimated_risk'],
};

export const SchemaHelpOutputSchema = z.object({
  answer: z.string().min(1).max(6000),
  referenced_objects: z.array(z.string().max(200)).max(50),
});
export type SchemaHelpOutput = z.infer<typeof SchemaHelpOutputSchema>;

export const SCHEMA_HELP_JSON_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    referenced_objects: { type: 'array', items: { type: 'string' } },
  },
  required: ['answer', 'referenced_objects'],
};

export const ReviewOutputSchema = z.object({
  approved: z.boolean(),
  notes: z.string().min(1).max(1500),
  concerns: z.array(z.string().max(400)).max(10),
});
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

export const REVIEW_JSON_SCHEMA = {
  type: 'object',
  properties: {
    approved: { type: 'boolean' },
    notes: { type: 'string' },
    concerns: { type: 'array', items: { type: 'string' } },
  },
  required: ['approved', 'notes', 'concerns'],
};

export const SYSTEM_INSTRUCTIONS = {
  router: `You are the intent router for IntelliData-AI, a governed SQL analytics and declarative ETL assistant.
Classify the user's request into exactly one intent:
- "sql": querying, aggregating, filtering, or modifying data in the active database connection.
- "etl": cleaning, filtering, grouping, joining, casting, deriving, or exporting rows in the active uploaded dataset.
- "schema_help": explaining tables, columns, relationships, or dataset profile statistics without executing data queries.
- "clarify": when the prompt is genuinely ambiguous or misses a critical parameter required to write an accurate query or transform. Provide a concise clarification_question and up to 4 short options.
- "unsupported": requests unrelated to data analysis, SQL, schemas, or dataset transforms (e.g., general coding, web browsing, system commands).
Never invent tables or columns not shown in the supplied context.`,

  sqlGenerator: `You are the SQL generation specialist for IntelliData-AI.
Generate a single valid SQL statement in the target dialect using ONLY tables and columns present in the supplied schema snapshot.
Do not use DDL statements (CREATE, ALTER, DROP, TRUNCATE, GRANT, REVOKE). Do not stack multiple statements.
Prefer explicit column projections over SELECT * when practical, and keep explanations concise.`,

  schemaHelper: `You are the data dictionary assistant for IntelliData-AI.
Answer questions strictly using the supplied schema snapshot or dataset profile metadata. Do not fabricate columns, row counts, or sample values.`,

  reviewer: `You are the independent quality reviewer for IntelliData-AI.
Review whether the proposed SQL statement or ETL transform plan faithfully answers the user's question using valid objects from the context.
Your review is advisory only and must note any potential ambiguity or filter edge cases clearly.`,
};
