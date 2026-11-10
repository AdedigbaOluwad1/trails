import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createCloudflareClient } from '../deploy/cloudflare';
import { parseJsonc } from '../deploy/jsonc';
import { ensureResources } from '../deploy/provision';
import { DEFAULT_AI_MODEL, renderDeployConfig, resourceNamesFrom } from '../deploy/render';

export interface PrepareOptions {
  env: Record<string, string | undefined>;
  baseConfigPath: string;
  outDir: string;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

export interface PrepareResult {
  configPath: string;
  secretsPath: string | null;
  warnings: string[];
}

function need(env: PrepareOptions['env'], name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Add it to the repository secrets or variables.`);
  return value;
}

export async function prepareDeploy(options: PrepareOptions): Promise<PrepareResult> {
  const { env, outDir } = options;
  const log = options.log ?? ((line: string) => console.log(line));
  const warnings: string[] = [];

  const accountId = need(env, 'CLOUDFLARE_ACCOUNT_ID');
  const token = need(env, 'CLOUDFLARE_API_TOKEN');
  const base = parseJsonc(readFileSync(options.baseConfigPath, 'utf8'));

  const client = createCloudflareClient({ accountId, token, fetch: options.fetch });
  const resources = await ensureResources(client, resourceNamesFrom(base), {
    d1Id: env.D1_DATABASE_ID?.trim(),
    kvId: env.KV_NAMESPACE_ID?.trim(),
  });
  for (const item of resources.created) log(`Created ${item}`);
  if (resources.created.length === 0) log('All Cloudflare resources already exist');

  if (!resources.r2Enabled) {
    warnings.push(
      'R2 is not enabled on this Cloudflare account, so the Worker is deploying without it. Case files are built on request instead of being stored. Enable R2 in the Cloudflare dashboard and re-run the workflow to turn storage on.',
    );
  }

  const accessTeamDomain = (env.ACCESS_TEAM_DOMAIN ?? '').trim().replace(/^https?:\/\//, '');
  const accessAud = (env.ACCESS_AUD ?? '').trim();
  const adminEmails = (env.ADMIN_EMAILS ?? '').trim();
  if (!accessTeamDomain || !accessAud) {
    warnings.push(
      'ACCESS_TEAM_DOMAIN or ACCESS_AUD is not set. The app will deploy but reject every sign-in until Cloudflare Access is configured.',
    );
  }
  if (!adminEmails) {
    warnings.push('ADMIN_EMAILS is not set. Nobody can become the first admin until it is.');
  }

  const secrets: Record<string, string> = {};
  for (const name of ['AI_KEY_HOSTED', 'AI_GATEWAY_AUTH_TOKEN']) {
    const value = env[name]?.trim();
    if (value) secrets[name] = value;
  }
  if (!secrets.AI_KEY_HOSTED) {
    warnings.push(
      'AI_KEY_HOSTED is not set. Investigations will fail until the Workers AI key is added.',
    );
  }

  const timeout = Number(env.AI_TIMEOUT_MS);
  const rendered = renderDeployConfig(base, {
    accountId,
    d1Id: resources.d1Id,
    kvId: resources.kvId,
    r2Enabled: resources.r2Enabled,
    accessTeamDomain,
    accessAud,
    adminEmails,
    aiModel: env.AI_MODEL?.trim() || DEFAULT_AI_MODEL,
    aiTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : undefined,
    workerName: env.WORKER_NAME?.trim() || undefined,
  });

  const configPath = join(outDir, 'wrangler.deploy.json');
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(rendered, null, 2)}\n`);

  let secretsPath: string | null = null;
  if (Object.keys(secrets).length > 0) {
    secretsPath = join(outDir, 'secrets.deploy.json');
    writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
  }
  return { configPath, secretsPath, warnings };
}

const entry = process.argv[1] ?? '';
if (entry.endsWith('prepare-deploy.ts')) {
  const outDir = join(import.meta.dirname, '..', '..');
  prepareDeploy({
    env: process.env,
    baseConfigPath: join(outDir, 'wrangler.jsonc'),
    outDir,
  })
    .then((result) => {
      for (const warning of result.warnings) console.log(`::warning::${warning}`);
      console.log(`Wrote ${result.configPath}`);
    })
    .catch((error: unknown) => {
      console.error(
        `::error::${error instanceof Error ? error.message : 'Deploy preparation failed'}`,
      );
      process.exitCode = 1;
    });
}
