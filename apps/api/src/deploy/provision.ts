import { CloudflareApiError, R2_NOT_ENABLED, type CloudflareClient } from './cloudflare';

export interface ResourceNames {
  d1Name: string;
  kvTitle: string;
  r2Bucket: string;
  queues: string[];
}

export interface Provisioned {
  d1Id: string;
  kvId: string;
  r2Enabled: boolean;
  created: string[];
}

export interface Overrides {
  d1Id?: string;
  kvId?: string;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

async function findD1(client: CloudflareClient, name: string) {
  const res = await client.get<{ uuid: string; name: string }[]>('/d1/database', {
    name,
    per_page: PAGE_SIZE,
  });
  return res.result?.find((db) => db.name === name)?.uuid;
}

async function ensureD1(client: CloudflareClient, name: string, created: string[]) {
  const existing = await findD1(client, name);
  if (existing) return existing;
  const res = await client.post<{ uuid: string }>('/d1/database', { name });
  if (!res.result?.uuid)
    throw new Error(`Cloudflare did not return an id for the database "${name}".`);
  created.push(`D1 database ${name}`);
  return res.result.uuid;
}

async function ensureKv(client: CloudflareClient, title: string, created: string[]) {
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await client.get<{ id: string; title: string }[]>('/storage/kv/namespaces', {
      page,
      per_page: PAGE_SIZE,
    });
    const items = res.result ?? [];
    const match = items.find((ns) => ns.title === title);
    if (match) return match.id;
    if (items.length < PAGE_SIZE) break;
  }
  const res = await client.post<{ id: string }>('/storage/kv/namespaces', { title });
  if (!res.result?.id)
    throw new Error(`Cloudflare did not return an id for the KV namespace "${title}".`);
  created.push(`KV namespace ${title}`);
  return res.result.id;
}

async function ensureBucket(client: CloudflareClient, name: string, created: string[]) {
  try {
    const res = await client.get<{ buckets?: { name: string }[] }>('/r2/buckets', {
      name_contains: name,
      per_page: 1000,
    });
    if (res.result?.buckets?.some((bucket) => bucket.name === name)) return true;
    await client.post('/r2/buckets', { name });
    created.push(`R2 bucket ${name}`);
    return true;
  } catch (error) {
    if (error instanceof CloudflareApiError && error.code === R2_NOT_ENABLED) return false;
    throw error;
  }
}

async function ensureQueues(client: CloudflareClient, names: string[], created: string[]) {
  const res = await client.get<{ queue_name?: string }[]>('/queues');
  const existing = new Set((res.result ?? []).map((queue) => queue.queue_name));
  for (const name of names) {
    if (existing.has(name)) continue;
    await client.post('/queues', { queue_name: name });
    created.push(`Queue ${name}`);
  }
}

export async function ensureResources(
  client: CloudflareClient,
  names: ResourceNames,
  overrides: Overrides = {},
): Promise<Provisioned> {
  const created: string[] = [];
  const d1Id = overrides.d1Id || (await ensureD1(client, names.d1Name, created));
  const kvId = overrides.kvId || (await ensureKv(client, names.kvTitle, created));
  const r2Enabled = await ensureBucket(client, names.r2Bucket, created);
  await ensureQueues(client, names.queues, created);
  return { d1Id, kvId, r2Enabled, created };
}
