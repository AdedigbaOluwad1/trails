import { z } from '@hono/zod-openapi';
import { CLASSIFIED_TYPES, EXECUTION_MODES } from '@trails/shared';

const classifiedTypes = z.array(z.enum(CLASSIFIED_TYPES));

export const CONFIG_SCHEMAS = {
  'policy.confidence_threshold': z.number().min(0).max(1),
  'policy.value_cap_minor': z.number().int().nonnegative(),
  'policy.auto_types': classifiedTypes,
  'policy.review_types': classifiedTypes,
  'policy.min_evidence_for_auto': z.number().int().min(1),
  'policy.execution_mode': z.enum(EXECUTION_MODES),
  'agent.max_steps': z.number().int().min(1).max(30),
  'agent.duplicate_window_minutes': z.number().int().min(1),
  'ai.active_profile': z.string().min(1),
} as const;

export type ConfigKey = keyof typeof CONFIG_SCHEMAS;
export type ConfigValues = { [K in ConfigKey]: z.infer<(typeof CONFIG_SCHEMAS)[K]> };

export const CONFIG_KEYS = Object.keys(CONFIG_SCHEMAS) as ConfigKey[];

export function isConfigKey(key: string): key is ConfigKey {
  return key in CONFIG_SCHEMAS;
}

export function configDefaults(aiActiveProfileFallback: string): ConfigValues {
  return {
    'policy.confidence_threshold': 0.9,
    'policy.value_cap_minor': 5_000_000,
    'policy.auto_types': ['failed_transfer_debit', 'duplicate_charge'],
    'policy.review_types': ['unauthorised_payment', 'merchant_non_delivery'],
    'policy.min_evidence_for_auto': 2,
    'policy.execution_mode': 'execute',
    'agent.max_steps': 8,
    'agent.duplicate_window_minutes': 10,
    'ai.active_profile': aiActiveProfileFallback,
  };
}
