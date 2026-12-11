import type express from 'express';
import { createAdminRouter } from './admin/adminRouter.js';
import { createAuthRouter, createUsersRouter } from './auth/authRouter.js';
import { createChatsRouter } from './chats/chatsRouter.js';
import { createConnectionsRouter } from './connections/connectionsRouter.js';
import { createDatasetsRouter, createFilesRouter, createUploadsRouter } from './files/filesRouter.js';
import { createConsentsRouter } from './llm/consentsRouter.js';
import { createResultsRouter } from './results/resultsRouter.js';
import { createProposalsRouter } from './sqlops/sqlRouter.js';
import { createTasksRouter } from './tasks/tasksRouter.js';

export function registerV1Routes(v1: express.Router): void {
  v1.use('/auth', createAuthRouter());
  v1.use('/me', createUsersRouter());
  v1.use('/me/consents', createConsentsRouter());
  v1.use('/connections', createConnectionsRouter());
  v1.use('/uploads', createUploadsRouter());
  v1.use('/files', createFilesRouter());
  v1.use('/datasets', createDatasetsRouter());
  v1.use('/tasks', createTasksRouter());
  v1.use('/proposals', createProposalsRouter());
  v1.use('/chats', createChatsRouter());
  v1.use('/results', createResultsRouter());
  v1.use('/admin', createAdminRouter());
}
