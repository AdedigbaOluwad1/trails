import { z } from '@hono/zod-openapi';
import { CONNECTION_AUTH_TYPES } from '@trails/shared';
import { epochMs, kebabKey } from './primitives';

const hostname = z
  .string()
  .toLowerCase()
  .regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/, 'Enter a host name such as api.example.com.')
  .max(253);

const secretValue = z.string().min(1).max(4096);

export const connectionSchema = z
  .object({
    id: z.string(),
    name: kebabKey,
    base_url: z.url(),
    allowed_hosts: z.array(hostname).min(1).max(20),
    auth_type: z.enum(CONNECTION_AUTH_TYPES),
    auth_header_name: z.string().nullable(),
    has_secret: z.boolean(),
    secret_updated_at: epochMs.nullable(),
    tools_using: z.number().int().nonnegative(),
    created_at: epochMs,
    updated_at: epochMs,
  })
  .openapi('Connection');

export const createConnectionBodySchema = z
  .object({
    name: kebabKey,
    base_url: z.url().refine((value) => value.startsWith('https://'), 'Use an https URL.'),
    allowed_hosts: z.array(hostname).min(1).max(20),
    auth_type: z.enum(CONNECTION_AUTH_TYPES),
    auth_header_name: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,60}$/)
      .optional(),
    secret: secretValue.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.auth_type === 'api_key_header' && !value.auth_header_name) {
      ctx.addIssue({
        code: 'custom',
        path: ['auth_header_name'],
        message: 'Name the header that carries the key.',
      });
    }
    if (value.auth_type !== 'none' && !value.secret) {
      ctx.addIssue({
        code: 'custom',
        path: ['secret'],
        message: 'Add the credential for this auth type.',
      });
    }
  })
  .openapi('CreateConnectionBody');

export const updateConnectionBodySchema = z
  .object({
    allowed_hosts: z.array(hostname).min(1).max(20).optional(),
    auth_header_name: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,60}$/)
      .optional(),
  })
  .strict()
  .openapi('UpdateConnectionBody');

export const setSecretBodySchema = z.object({ secret: secretValue }).openapi('SetSecretBody');

export const connectionTestResultSchema = z
  .object({
    ok: z.boolean(),
    status: z.number().int().nullable(),
    latency_ms: z.number().int(),
    error: z.string().nullable(),
  })
  .openapi('ConnectionTestResult');
