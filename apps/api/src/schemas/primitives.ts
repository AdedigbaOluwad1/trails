import { z } from '@hono/zod-openapi';

export const epochMs = z.number().int().nonnegative().openapi({ example: 1767225600000 });

export const minorUnits = z.number().int().nonnegative().openapi({ example: 250000 });

export const sha256Hex = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .openapi({ example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' });

export const unitInterval = z.number().min(0).max(1);

export const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const jsonRecord = z.record(z.string(), z.unknown());

export const snakeKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Use lowercase letters, digits and underscores.');

export const kebabKey = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,63}$/, 'Use lowercase letters, digits and hyphens.');

export const reasonText = z.string().trim().min(10).max(500);

export const idPathParam = (example: string) =>
  z.object({
    id: z
      .string()
      .min(1)
      .openapi({ param: { name: 'id', in: 'path' }, example }),
  });

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

const LOCAL_URL = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?:\/|$)/;

export const secureUrl = z
  .url()
  .refine((value) => value.startsWith('https://') || LOCAL_URL.test(value), 'Use an https URL.');
