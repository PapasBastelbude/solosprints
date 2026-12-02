import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import type { AppConfig } from './config.js';
import type { DbInstance } from './db/database.js';
import { createMcpRouter } from './mcp/router.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/auth.js';
import { createCalendarRouter } from './routes/calendar.js';
import { createFocusRouter } from './routes/focus.js';
import { createGoalsRouter } from './routes/goals.js';
import { createHealthRouter } from './routes/health.js';
import { createRitualsRouter } from './routes/rituals.js';
import { createSidequestsRouter } from './routes/sidequests.js';
import { createSprintsRouter } from './routes/sprints.js';
import { createTransferRouter } from './routes/transfer.js';
import { createWorkItemsRouter } from './routes/workItems.js';
import { createWorkspaceRouter } from './routes/workspace.js';

export function createApp(db: DbInstance, config: AppConfig): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: true,
      credentials: true,
      exposedHeaders: ['Mcp-Session-Id', 'MCP-Protocol-Version'],
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));

  // Auth gate applies to /api/* except health, auth endpoints, calendar .ics feed & google callback
  app.use('/api', createAuthMiddleware(db, config));

  app.use('/api/health', createHealthRouter(db));
  app.use('/api/v1/auth', createAuthRouter(db, config));
  app.use('/api/v1/workspace', createWorkspaceRouter(db, config));
  app.use('/api/v1/work-items', createWorkItemsRouter(db, config));
  app.use('/api/v1/goals', createGoalsRouter(db));
  app.use('/api/v1/sprints', createSprintsRouter(db, config));
  app.use('/api/v1/focus', createFocusRouter(db));
  app.use('/api/v1/rituals', createRitualsRouter(db, config));
  app.use('/api/v1/sidequests', createSidequestsRouter(db, config));
  app.use('/api/v1/calendar', createCalendarRouter(db, config));
  app.use('/api/v1', createTransferRouter(db, config));

  // Built-in stateless Streamable HTTP MCP endpoint (/mcp)
  app.use('/mcp', createMcpRouter(db, config));

  // Serve built client SPA when present
  if (fs.existsSync(config.publicDir)) {
    app.use(express.static(config.publicDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path === '/mcp' || req.path.startsWith('/mcp/')) {
        return next();
      }
      const indexFile = path.join(config.publicDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
        return;
      }
      next();
    });
  }

  app.use(errorHandler);
  return app;
}
