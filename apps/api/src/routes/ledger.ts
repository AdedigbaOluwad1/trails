import type { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { define, itemsOf } from '../contracts/define';
import { requireWorkspacePermission } from '../middleware/auth';
import {
  ledgerBlockSchema,
  ledgerEntryPageQuerySchema,
  ledgerEntryPageSchema,
  ledgerStatusSchema,
  proofBundleSchema,
  verifyQuerySchema,
  verifyResultSchema,
} from '../schemas/ledger';
import { idPathParam } from '../schemas/primitives';
import {
  getCaseProof,
  getLedgerStatus,
  listLedgerBlocks,
  listLedgerEntries,
  verifyLedger,
} from '../services/ledger';
import type { HonoEnv } from '../types';
import { createRouter } from './router';
import { assertCaseContentVisible } from '../services/caseView';
import { sessionPermissions } from '../services/session';

// `define` builds loosely typed routes, so the validated input is read back through its schema type.
const validated = <S extends z.ZodType>(
  c: Context<HonoEnv>,
  target: 'query' | 'param',
): z.infer<S> =>
  (c.req as unknown as { valid: (t: string) => unknown }).valid(target) as z.infer<S>;

const caseId = idPathParam('cas_01J9Z');

const statusRoute = define({
  id: 'getLedgerStatus',
  method: 'get',
  path: '/ledger/status',
  tag: 'Ledger',
  summary: 'Last verification, last block and last anchor of each kind',
  task: 'L07',
  permission: 'ledger.view',
  middleware: [requireWorkspacePermission('ledger.view')],
  ok: ledgerStatusSchema,
});

const verifyRoute = define({
  id: 'verifyLedger',
  method: 'get',
  path: '/ledger/verify',
  tag: 'Ledger',
  summary: 'Verify both chains, blocks, signatures and anchors over a range',
  task: 'L07',
  permission: 'ledger.verify',
  middleware: [requireWorkspacePermission('ledger.verify')],
  query: verifyQuerySchema,
  ok: verifyResultSchema,
});

const entriesRoute = define({
  id: 'listLedgerEntries',
  method: 'get',
  path: '/ledger/entries',
  tag: 'Ledger',
  summary: 'Ledger entries (hashes and metadata only)',
  task: 'L07',
  permission: 'ledger.view',
  middleware: [requireWorkspacePermission('ledger.view')],
  query: ledgerEntryPageQuerySchema,
  ok: ledgerEntryPageSchema,
});

const blocksRoute = define({
  id: 'listLedgerBlocks',
  method: 'get',
  path: '/ledger/blocks',
  tag: 'Ledger',
  summary: 'Sealed blocks, newest first',
  task: 'L07',
  permission: 'ledger.view',
  middleware: [requireWorkspacePermission('ledger.view')],
  ok: itemsOf(ledgerBlockSchema, 'LedgerBlockList'),
});

const proofRoute = define({
  id: 'getCaseProof',
  method: 'get',
  path: '/cases/{id}/proof',
  tag: 'Ledger',
  summary: 'Proof bundle for one case, verifiable offline',
  task: 'L07',
  permission: 'proof.download',
  middleware: [requireWorkspacePermission('proof.download')],
  params: caseId,
  ok: proofBundleSchema,
  errors: [404, 409],
});

export const ledgerRoutes = createRouter()
  .openapi(statusRoute, async (c) =>
    c.json(await getLedgerStatus({ db: c.get('db'), scope: c.get('scope'), kv: c.env.CACHE }), 200),
  )
  .openapi(verifyRoute, async (c) =>
    c.json(
      await verifyLedger(
        { db: c.get('db'), scope: c.get('scope'), kv: c.env.CACHE },
        validated<typeof verifyQuerySchema>(c, 'query'),
      ),
      200,
    ),
  )
  .openapi(entriesRoute, async (c) =>
    c.json(
      await listLedgerEntries(
        { db: c.get('db'), scope: c.get('scope') },
        validated<typeof ledgerEntryPageQuerySchema>(c, 'query'),
      ),
      200,
    ),
  )
  .openapi(blocksRoute, async (c) =>
    c.json(await listLedgerBlocks({ db: c.get('db'), scope: c.get('scope') }), 200),
  )
  .openapi(proofRoute, async (c) => {
    const id = validated<typeof caseId>(c, 'param').id;
    await assertCaseContentVisible(
      c.get('db'),
      c.get('scope'),
      id,
      sessionPermissions(c.get('user').role),
    );
    return c.json(await getCaseProof({ db: c.get('db'), scope: c.get('scope') }, id), 200);
  });
