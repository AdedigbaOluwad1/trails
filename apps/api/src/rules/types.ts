import type { z } from '@hono/zod-openapi';
import type { ruleSchema } from '../schemas/rules';

export type { RuleExpression } from '../schemas/rules';
export type Rule = z.infer<typeof ruleSchema>;
