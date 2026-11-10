import { z } from '@hono/zod-openapi';
import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ConfigValidationError } from './config/service';
import type { HonoEnv } from './types';

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const errorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'validation_error' }),
      message: z.string(),
      details: z.unknown().optional(),
      request_id: z.string().optional(),
    }),
  })
  .openapi('Error');

export function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: errorSchema } },
  };
}

export const COMMON_ERRORS = {
  400: errorResponse('Validation error'),
  401: errorResponse('Authentication required'),
  500: errorResponse('Unexpected error'),
} as const;

function body(c: Context<HonoEnv>, code: string, message: string, details?: unknown) {
  return {
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
      request_id: c.get('requestId'),
    },
  };
}

export const onError: ErrorHandler<HonoEnv> = (err, c) => {
  if (err instanceof HttpError) {
    return c.json(body(c, err.code, err.message, err.details), err.status);
  }
  if (err instanceof ConfigValidationError) {
    return c.json(body(c, 'validation_error', 'Invalid configuration', err.issues), 400);
  }
  if (err instanceof HTTPException) {
    const status = err.status as ContentfulStatusCode;
    return c.json(body(c, status === 400 ? 'bad_request' : 'http_error', err.message), status);
  }
  console.error(
    JSON.stringify({
      level: 'error',
      msg: 'unhandled_error',
      request_id: c.get('requestId'),
      error: err instanceof Error ? `${err.name}: ${err.message}` : 'unknown',
    }),
  );
  return c.json(body(c, 'internal_error', 'Something went wrong'), 500);
};

export const notFound: NotFoundHandler<HonoEnv> = (c) =>
  c.json(body(c, 'not_found', 'Route not found'), 404);

export function validationHook(
  result:
    | { success: true }
    | {
        success: false;
        target?: string;
        error: { issues: readonly { path: PropertyKey[]; message: string }[] };
      },
  c: Context<HonoEnv>,
) {
  if (result.success) return;
  const details = result.error.issues.map((issue) => ({
    ...(result.target ? { in: result.target } : {}),
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
  return c.json(body(c, 'validation_error', 'Request validation failed', details), 400);
}
