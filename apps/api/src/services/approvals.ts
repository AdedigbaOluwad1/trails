import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getCaseAction, listEventsForActions, listWorkspaceActions } from '../db/repos/caseActions';
import { getCaseById } from '../db/repos/cases';
import { getCaseTypeVersionById } from '../db/repos/caseTypes';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
import { HttpError } from '../errors';
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';
import {
  canViewSensitive,
  inquiriesOf,
  presentAction,
  type CaseViewerPermission,
} from './caseView';
import { stateOf } from '../actions/transitions';

type ApprovalState = 'awaiting_approval' | 'shadow' | 'all';

async function actionKinds(db: Db, scope: Scope, caseId: string) {
  const row = await getCaseById(db, scope, caseId);
  const version = row ? await getCaseTypeVersionById(db, scope, row.caseTypeVersionId) : undefined;
  const parsed = version
    ? caseTypeDefinitionSchema.safeParse(JSON.parse(version.definitionJson))
    : null;
  const actions = parsed?.success ? parsed.data.actions : [];
  return {
    kinds: new Map(actions.map((action) => [action.key, action.kind])),
    inquiries: inquiriesOf(actions),
  };
}

async function view(
  db: Db,
  scope: Scope,
  action: Awaited<ReturnType<typeof getCaseAction>> & object,
  events: Awaited<ReturnType<typeof listEventsForActions>>,
  definitions: Awaited<ReturnType<typeof actionKinds>>,
) {
  const investigation = await getLatestInvestigationForCase(db, scope, action.caseId);
  const row = await getCaseById(db, scope, action.caseId);
  return presentAction(
    { action, events },
    definitions.kinds.get(action.actionKey) ?? 'internal',
    investigation?.reasoning ?? '',
    row?.externalRef ?? null,
    row?.currency,
    definitions.inquiries.get(action.actionKey) ?? null,
  );
}

export async function listApprovals(
  db: Db,
  scope: Scope,
  query: { state: ApprovalState; page: number; page_size: number },
  permissions: readonly CaseViewerPermission[],
) {
  const actions = await listWorkspaceActions(db, scope);
  const hiddenCases = new Set<string>();
  if (!canViewSensitive(permissions)) {
    for (const caseId of new Set(actions.map((a) => a.caseId))) {
      if ((await getCaseById(db, scope, caseId))?.sensitive) hiddenCases.add(caseId);
    }
  }
  const all = actions.filter((action) => !hiddenCases.has(action.caseId));
  const events = await listEventsForActions(
    db,
    scope,
    all.map((a) => a.id),
  );
  const matching = all.filter((action) => {
    const state = stateOf(events.filter((e) => e.actionId === action.id));
    return query.state === 'all' || state === query.state;
  });
  const slice = matching.slice((query.page - 1) * query.page_size, query.page * query.page_size);
  const kindsByCase = new Map<string, Awaited<ReturnType<typeof actionKinds>>>();
  const items = [];
  for (const action of slice) {
    if (!kindsByCase.has(action.caseId)) {
      kindsByCase.set(action.caseId, await actionKinds(db, scope, action.caseId));
    }
    items.push(
      await view(
        db,
        scope,
        action,
        events.filter((e) => e.actionId === action.id),
        kindsByCase.get(action.caseId)!,
      ),
    );
  }
  return { items, total: matching.length, page: query.page, pageSize: query.page_size };
}

export async function getActionView(db: Db, scope: Scope, id: string) {
  const action = await getCaseAction(db, scope, id);
  if (!action) throw new HttpError(404, 'not_found', 'That action does not exist.');
  const events = await listEventsForActions(db, scope, [id]);
  return view(db, scope, action, events, await actionKinds(db, scope, action.caseId));
}
