export interface DeployInputs {
  accountId: string;
  d1Id: string;
  kvId: string;
  r2Enabled?: boolean;
  accessTeamDomain: string;
  accessAud: string;
  adminEmails: string;
  aiModel: string;
  aiTimeoutMs?: number;
  workerName?: string;
  queueConcurrency?: number;
}

type Json = Record<string, unknown>;

export const DEFAULT_AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

function firstOf(base: Json, key: string): Json {
  const list = base[key];
  if (!Array.isArray(list) || list.length === 0 || typeof list[0] !== 'object') {
    throw new Error(`The base configuration has no ${key} entry.`);
  }
  return list[0] as Json;
}

export function resourceNamesFrom(base: Json) {
  const d1 = firstOf(base, 'd1_databases');
  const r2 = firstOf(base, 'r2_buckets');
  const queues = (base.queues ?? {}) as { producers?: Json[]; consumers?: Json[] };
  const names = new Set<string>();
  for (const producer of queues.producers ?? []) names.add(String(producer.queue));
  for (const consumer of queues.consumers ?? []) {
    names.add(String(consumer.queue));
    if (consumer.dead_letter_queue) names.add(String(consumer.dead_letter_queue));
  }
  return {
    d1Name: String(d1.database_name),
    kvTitle: `${String(base.name)}-cache`,
    r2Bucket: String(r2.bucket_name),
    queues: [...names],
  };
}

export function renderDeployConfig(base: Json, input: DeployInputs): Json {
  const config = structuredClone(base) as Json;
  delete config.$schema;
  if (input.workerName) config.name = input.workerName;

  firstOf(config, 'd1_databases').database_id = input.d1Id;
  firstOf(config, 'kv_namespaces').id = input.kvId;
  if (input.r2Enabled === false) delete config.r2_buckets;

  const queues = config.queues as { consumers?: Json[]; producers?: Json[] } | undefined;
  const mainQueue = (queues?.producers?.[0] as Json | undefined)?.queue;
  for (const consumer of queues?.consumers ?? []) {
    if (consumer.queue === mainQueue) consumer.max_concurrency = input.queueConcurrency ?? 3;
  }

  const profile: Json = {
    name: 'hosted',
    label: 'Workers AI',
    kind: 'hosted',
    base_url: `https://api.cloudflare.com/client/v4/accounts/${input.accountId}/ai/v1`,
    model: input.aiModel || DEFAULT_AI_MODEL,
    ...(input.aiTimeoutMs ? { timeout_ms: input.aiTimeoutMs } : {}),
  };

  config.vars = {
    ...((config.vars as Json | undefined) ?? {}),
    AUTH_MODE: 'access',
    ADMIN_EMAILS: input.adminEmails,
    ACCESS_TEAM_DOMAIN: input.accessTeamDomain,
    ACCESS_AUD: input.accessAud,
    INVESTIGATE_INLINE: 'false',
    AI_PROFILES: JSON.stringify([profile]),
    AI_ACTIVE_PROFILE: 'hosted',
  };
  return config;
}
