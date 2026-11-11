import { ID_PREFIXES } from '@trails/shared';
import { generateOneTimePassword, hashPassword } from '../auth/password';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { isUniqueViolation } from '../db/errors';
import { newId } from '../db/ids';
import { scopeFor } from '../db/scope';
import { emailOrStaffIdTakenAcrossWorkspaces, staffInsert } from '../db/repos/staff';
import {
  countStaffByWorkspaceAcrossWorkspaces,
  getWorkspaceById,
  listGaugesAcrossWorkspaces,
  listTenantTotalsAcrossWorkspaces,
  listWorkspaces,
  tenantInviteInsert,
  workspaceInsert,
  workspaceStatusUpdate,
  type WorkspaceRow,
} from '../db/repos/platform';
import { HttpError } from '../errors';
import { sha256Hex } from '../ledger/canonical';
import { appendEntry } from '../ledger/writer';
import { COUNTER_METRICS, TOOL_HEALTH_COLOURS } from './platformCounters';
import { bucketCount } from './platformMetrics';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface TenantDeps {
  db: Db;
  operatorEmail: string;
  now?: () => number;
}

export interface CreateTenantInput {
  name: string;
  slug: string;
  plan: 'pilot' | 'standard' | 'enterprise';
  region: 'ng' | 'gh' | 'ke' | 'za';
  first_admin_email: string;
  first_admin_name: string;
}

interface Totals {
  usage: Map<string, Map<string, number>>;
  gauges: Map<string, Map<string, number>>;
  members: Map<string, number>;
}

async function loadTotals(db: Db): Promise<Totals> {
  const [usageRows, gaugeRows, memberRows] = await Promise.all([
    listTenantTotalsAcrossWorkspaces(db),
    listGaugesAcrossWorkspaces(db),
    countStaffByWorkspaceAcrossWorkspaces(db),
  ]);
  const usage = new Map<string, Map<string, number>>();
  for (const row of usageRows) {
    const metrics = usage.get(row.workspaceId) ?? new Map<string, number>();
    metrics.set(row.metric, Number(row.total));
    usage.set(row.workspaceId, metrics);
  }
  const gauges = new Map<string, Map<string, number>>();
  for (const row of gaugeRows) {
    const metrics = gauges.get(row.workspaceId) ?? new Map<string, number>();
    metrics.set(row.metric, row.value);
    gauges.set(row.workspaceId, metrics);
  }
  return {
    usage,
    gauges,
    members: new Map(memberRows.map((row) => [row.workspaceId, row.total])),
  };
}

function toTenant(row: WorkspaceRow, totals: Totals) {
  const usage = totals.usage.get(row.id);
  const gauges = totals.gauges.get(row.id);
  const cost = usage?.get(COUNTER_METRICS.costMinor);
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    region: row.region,
    status: row.status,
    created_at: row.createdAt,
    usage: {
      cases_opened: bucketCount(usage?.get(COUNTER_METRICS.casesOpened) ?? 0),
      investigations: bucketCount(usage?.get(COUNTER_METRICS.investigations) ?? 0),
      tokens: bucketCount(usage?.get(COUNTER_METRICS.tokens) ?? 0),
      cost_minor: cost === undefined ? null : cost,
      actions_sent: bucketCount(usage?.get(COUNTER_METRICS.actionsSent) ?? 0),
    },
    tool_health: Object.fromEntries(
      TOOL_HEALTH_COLOURS.map((colour) => [colour, gauges?.get(`tool_health_${colour}`) ?? 0]),
    ) as Record<(typeof TOOL_HEALTH_COLOURS)[number], number>,
    member_count: totals.members.get(row.id) ?? 0,
  };
}

export async function listTenants(db: Db, page: number, pageSize: number) {
  const [{ items, total }, totals] = await Promise.all([
    listWorkspaces(db, page, pageSize),
    loadTotals(db),
  ]);
  return { items: items.map((row) => toTenant(row, totals)), total, page, pageSize };
}

export async function getTenant(db: Db, id: string) {
  const row = await getWorkspaceById(db, id);
  if (!row) throw new HttpError(404, 'not_found', 'That workspace does not exist.');
  return toTenant(row, await loadTotals(db));
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomStaffId() {
  return String(100000 + Math.floor(Math.random() * 900000));
}

export async function createTenant(deps: TenantDeps, input: CreateTenantInput) {
  const now = (deps.now ?? Date.now)();
  const email = input.first_admin_email.trim().toLowerCase();
  let staffId = randomStaffId();
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = await emailOrStaffIdTakenAcrossWorkspaces(deps.db, email, staffId);
    if (taken.email) {
      throw new HttpError(409, 'conflict', 'That admin email is already in use.');
    }
    if (!taken.staffId) break;
    staffId = randomStaffId();
  }
  const workspaceId = newId(ID_PREFIXES.workspace, now);
  const staffRowId = newId(ID_PREFIXES.staff, now);
  const tokenHash = await sha256Hex(randomToken());
  const oneTimePassword = generateOneTimePassword();
  const passwordHash = await hashPassword(oneTimePassword);
  try {
    await runAtomically(deps.db, [
      workspaceInsert(deps.db, {
        id: workspaceId,
        name: input.name,
        slug: input.slug,
        plan: input.plan,
        region: input.region,
        createdAt: now,
        updatedAt: now,
      }),
      staffInsert(deps.db, scopeFor(workspaceId), {
        id: staffRowId,
        staffId,
        name: input.first_admin_name,
        email,
        role: 'admin',
        status: 'invited',
        invitedBy: deps.operatorEmail,
        passwordHash,
        mustChangePassword: true,
        createdAt: now,
        lastSignInAt: null,
      }),
      tenantInviteInsert(deps.db, {
        id: newId(ID_PREFIXES.tenantInvite, now),
        tenantId: workspaceId,
        staffRowId,
        email,
        tokenHash,
        expiresAt: now + INVITE_TTL_MS,
        createdAt: now,
      }),
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, 'conflict', 'That slug or admin email is already in use.');
    }
    throw error;
  }
  return {
    ...(await getTenant(deps.db, workspaceId)),
    first_admin: { email, staff_id: staffId, one_time_password: oneTimePassword },
  };
}

async function transition(
  deps: TenantDeps,
  id: string,
  from: WorkspaceRow['status'],
  to: WorkspaceRow['status'],
  payload: Record<string, unknown>,
) {
  const row = await getWorkspaceById(deps.db, id);
  if (!row) throw new HttpError(404, 'not_found', 'That workspace does not exist.');
  if (row.status !== from) {
    throw new HttpError(409, 'conflict', `That workspace is already ${row.status}.`);
  }
  const now = (deps.now ?? Date.now)();
  await runAtomically(deps.db, [workspaceStatusUpdate(deps.db, id, to, now)]);
  await appendEntry(
    deps.db,
    scopeFor(id),
    {
      kind: 'suspension',
      output: { ...payload, operator: deps.operatorEmail },
      payload: { ...payload, operator: deps.operatorEmail },
    },
    { now: deps.now },
  );
  return getTenant(deps.db, id);
}

export function suspendTenant(deps: TenantDeps, id: string, reason: string) {
  return transition(deps, id, 'active', 'suspended', { action: 'suspended', reason });
}

export function restoreTenant(deps: TenantDeps, id: string) {
  return transition(deps, id, 'suspended', 'active', { action: 'restored' });
}
