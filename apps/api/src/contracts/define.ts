import { createRoute, z } from '@hono/zod-openapi';
import type { RouteConfig } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { errorResponse } from '../errors';
import type { PERMISSION_NAMES } from '../schemas/access';

export type ContractPermission =
  (typeof PERMISSION_NAMES)[number] | 'authenticated' | 'api_key' | 'signed_webhook';

export type ContractError = 400 | 401 | 403 | 404 | 409 | 429;

const ERROR_TEXT: Record<ContractError, string> = {
  400: 'Validation error',
  401: 'Authentication required',
  403: 'Not allowed',
  404: 'Not found',
  409: 'Conflict with the current state',
  429: 'Too many requests',
};

export interface ContractSpec {
  id: string;
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  tag: string;
  summary: string;
  task: string;
  permission: ContractPermission;
  params?: z.ZodObject;
  query?: z.ZodObject;
  headers?: z.ZodObject;
  body?: z.ZodType;
  ok?: z.ZodType;
  status?: 200 | 201 | 202 | 204;
  errors?: ContractError[];
  middleware?: MiddlewareHandler[];
}

export function define(spec: ContractSpec) {
  const status = spec.status ?? 200;
  const errors = spec.errors ?? [];
  const responses: Record<number, unknown> = {
    [status]:
      status === 204 || !spec.ok
        ? { description: 'Done' }
        : { description: spec.summary, content: { 'application/json': { schema: spec.ok } } },
    401: errorResponse(ERROR_TEXT[401]),
  };
  for (const code of errors) responses[code] = errorResponse(ERROR_TEXT[code]);
  if (spec.permission !== 'authenticated' && !responses[403]) {
    responses[403] = errorResponse(ERROR_TEXT[403]);
  }
  if (spec.body && !responses[400]) responses[400] = errorResponse(ERROR_TEXT[400]);

  const request: NonNullable<RouteConfig['request']> = {};
  if (spec.params) request.params = spec.params;
  if (spec.query) request.query = spec.query;
  if (spec.headers) request.headers = spec.headers;
  if (spec.body) {
    request.body = { required: true, content: { 'application/json': { schema: spec.body } } };
  }

  return createRoute({
    operationId: spec.id,
    method: spec.method,
    path: spec.path,
    tags: [spec.tag],
    summary: spec.summary,
    description: spec.middleware
      ? `Requires ${spec.permission}.`
      : `Contract only until ${spec.task} lands. Requires ${spec.permission}.`,
    ...(spec.middleware ? { middleware: spec.middleware } : {}),
    request,
    responses: responses as RouteConfig['responses'],
    'x-task': spec.task,
    'x-permission': spec.permission,
  } as RouteConfig);
}

export function itemsOf<T extends z.ZodType>(item: T, name: string) {
  return z.object({ items: z.array(item) }).openapi(name);
}
