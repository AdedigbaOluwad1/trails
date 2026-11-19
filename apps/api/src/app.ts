import { OpenAPIHono } from '@hono/zod-openapi';
import { APP_NAME } from '@trails/shared';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { recordDeploymentMode } from './security/deploymentRecord';
import { configureEgress } from './security/egress';
import { enqueueCaseInvestigation, enqueueInvestigation } from './queue/producer';
import { createDb, type Db } from './db/client';
import { notFound, onError, validationHook } from './errors';
import { ConfigService } from './config/service';
import { attachScope, createAuth } from './middleware/auth';
import { workspaceGuard } from './middleware/planes';
import { logger } from './middleware/logger';
import { requestId } from './middleware/requestId';
import { registerContracts } from './contracts';
import { noticesForRequest } from './live/protocol';
import { configureLive, publishLive } from './live/publish';
import { health } from './routes/health';
import { live } from './routes/live';
import { ledgerRoutes } from './routes/ledger';
import { settingsRoutes } from './routes/settings';
import { audit } from './routes/audit';
import { config } from './routes/config';
import { connections } from './routes/connections';
import { caseTypes } from './routes/caseTypes';
import { apiKeys } from './routes/apiKeys';
import { caseRoutes } from './routes/cases';
import { caseDecisionRoutes } from './routes/caseDecisions';
import { intake, intakeWebhook } from './routes/intake';
import { packs } from './routes/packs';
import { tools } from './routes/tools';
import { disputes } from './routes/disputes';
import { insights } from './routes/insights';
import { metrics } from './routes/metrics';
import { team } from './routes/team';
import { me } from './routes/me';
import { platformRoutes } from './routes/platform';
import { workspaceMetrics } from './routes/workspaceMetrics';
import { session } from './routes/session';
import { adminAuth } from './routes/adminAuth';
import type { AuthUser, HonoEnv } from './types';
import { APP_VERSION } from './version';

export const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: `${APP_NAME} API`, version: APP_VERSION },
} as const;

export interface AppDeps {
  db?: Db;
  devUser?: AuthUser;
  fetch?: typeof fetch;
  enqueue?: (disputeId: string) => Promise<void>;
  enqueueCase?: (caseId: string) => Promise<void>;
}

function executionContext(c: Context<HonoEnv>) {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

export function createApp(deps: AppDeps = {}) {
  const app = new OpenAPIHono<HonoEnv>({ defaultHook: validationHook });

  app.use('*', requestId, logger);
  app.use(
    '/api/*',
    createMiddleware<HonoEnv>(async (c, next) => {
      configureEgress(c.env);
      configureLive(c.env);
      const db = deps.db ?? createDb(c.env.DB);
      c.set('db', db);
      c.set('fetchFn', deps.fetch ?? fetch);
      c.set(
        'enqueueCase',
        deps.enqueueCase
          ? (_scope, caseId) => deps.enqueueCase!(caseId)
          : (scope, caseId) =>
              enqueueCaseInvestigation(c.env, scope, caseId, {
                db,
                config: new ConfigService({
                  db,
                  scope,
                  kv: c.env.CACHE,
                  aiActiveProfileFallback: c.env.AI_ACTIVE_PROFILE,
                }),
                fetch: c.get('fetchFn'),
                ctx: executionContext(c),
              }),
      );
      await next();
    }),
  );
  app.use('/api/*', createAuth({ testUser: deps.devUser }));
  app.use('/api/*', workspaceGuard);
  app.use('/api/*', attachScope);
  app.use(
    '/api/*',
    createMiddleware<HonoEnv>(async (c, next) => {
      const scope = c.get('scope');
      if (scope) {
        const db = c.get('db');
        await recordDeploymentMode(db, scope);
        c.set(
          'config',
          new ConfigService({
            db,
            scope,
            kv: c.env.CACHE,
            aiActiveProfileFallback: c.env.AI_ACTIVE_PROFILE,
          }),
        );
        c.set(
          'enqueue',
          deps.enqueue ??
            ((disputeId) =>
              enqueueInvestigation(c.env, scope, disputeId, {
                db,
                config: c.get('config'),
                fetch: c.get('fetchFn'),
                ctx: executionContext(c),
              })),
        );
      }
      await next();
    }),
  );
  app.use(
    '/api/*',
    createMiddleware<HonoEnv>(async (c, next) => {
      await next();
      const scope = c.get('scope');
      const notices = noticesForRequest(c.req.method, c.req.path, c.res.status);
      if (!scope || notices.length === 0) return;
      const sent = publishLive(scope, notices);
      const ctx = executionContext(c);
      if (ctx) ctx.waitUntil(sent);
      else await sent;
    }),
  );
  app.onError(onError);
  app.notFound(notFound);

  app.route('/api/v1', health);
  app.route('/api/v1', me);
  app.route('/api/v1', live);
  app.route('/api/v1', session);
  app.route('/api/v1', adminAuth);
  app.route('/api/v1', disputes);
  app.route('/api/v1', audit);
  app.route('/api/v1', metrics);
  app.route('/api/v1', insights);
  app.route('/api/v1', team);
  app.route('/api/v1', config);
  app.route('/api/v1', connections);
  app.route('/api/v1', tools);
  app.route('/api/v1', caseTypes);
  app.route('/api/v1', packs);
  app.route('/api/v1', apiKeys);
  app.route('/api/v1', caseRoutes);
  app.route('/api/v1', caseDecisionRoutes);
  app.route('/api/v1', ledgerRoutes);
  app.route('/api/v1', settingsRoutes);
  app.route('/api/v1', workspaceMetrics);
  app.route('/api/v1', platformRoutes);
  app.route('/api/v1', intake);
  app.route('/api/v1', intakeWebhook);

  registerContracts(app);

  app.doc31('/api/v1/openapi.json', OPENAPI_CONFIG);

  return app;
}
