import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { PERMISSION_NAMES } from '../schemas/access';
import { CONTRACTS } from './index';

type Operation = {
  operationId?: string;
  tags?: string[];
  'x-task'?: string;
  'x-permission'?: string;
};
type Doc = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown> };
};

const doc = createApp().getOpenAPI31Document({
  openapi: '3.1.0',
  info: { title: 't', version: '0' },
}) as unknown as Doc;

const contractOps = CONTRACTS.map((route) => ({
  method: route.method,
  path: `/api/v1${route.path.replace(/\{(\w+)\}/g, '{$1}')}`,
  route,
}));

describe('contract-only endpoints', () => {
  it('registers every contract in the served OpenAPI document', () => {
    for (const { method, path } of contractOps) {
      expect(doc.paths[path]?.[method], `${method} ${path}`).toBeDefined();
    }
  });

  it('has unique operation ids and unique method and path pairs', () => {
    const ids = CONTRACTS.map((r) => (r as { operationId?: string }).operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const pairs = contractOps.map((o) => `${o.method} ${o.path}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('names the task that delivers each endpoint and the permission it needs', () => {
    for (const { method, path } of contractOps) {
      const op = doc.paths[path]![method]!;
      expect(op['x-task'], `${method} ${path}`).toMatch(/^[A-Z]\d{2}$/);
      const permission = op['x-permission'] ?? '';
      expect(
        [...PERMISSION_NAMES, 'authenticated', 'api_key', 'signed_webhook'],
        `${method} ${path}`,
      ).toContain(permission);
    }
  });

  it('does not collide with a route that is already served', async () => {
    const app = createApp();
    const live = app.routes.map((r) => `${r.method.toLowerCase()} ${r.path}`);
    const contract = new Set(
      contractOps.map((o) => `${o.method} ${o.path.replace(/\{(\w+)\}/g, ':$1')}`),
    );
    expect(live.filter((entry) => contract.has(entry))).toEqual([]);
  });

  it('is not served until implemented', async () => {
    const app = createApp();
    const res = await app.request('/api/v1/tools', {}, {} as never);
    expect([401, 404]).toContain(res.status);
  });

  it('exposes the schemas the web screens need', () => {
    const names = Object.keys(doc.components.schemas);
    for (const name of [
      'ToolDefinition',
      'ToolDetail',
      'Connection',
      'CaseTypeDefinition',
      'RuleExpression',
      'ActionDefinition',
      'Action',
      'CaseView',
      'CaseSupportView',
      'LedgerEntry',
      'LedgerBlock',
      'LedgerAnchor',
      'ProofBundle',
      'VerifyResult',
      'SafetySettings',
      'Tenant',
      'PlatformHealth',
      'Session',
      'Permission',
    ]) {
      expect(names, name).toContain(name);
    }
  });

  it('returns no secret fields from any read shape', () => {
    const text = JSON.stringify(doc.components.schemas);
    const readShapes = ['Connection', 'ApiKey', 'WebhookEndpoint', 'IntakeEndpoint'];
    for (const name of readShapes) {
      const schema = JSON.stringify(doc.components.schemas[name]);
      expect(schema, name).not.toMatch(/"(secret|signing_secret|secret_ciphertext)"/);
    }
    expect(text.length).toBeGreaterThan(0);
  });
});
