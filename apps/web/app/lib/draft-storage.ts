import type { CaseTypeDefinition } from '~/api/generated/model';

const PREFIX = 'trails.case-type-draft.';

export const draftKey = (caseTypeId: string, versionId: string) =>
  `${PREFIX}${caseTypeId}.${versionId}`;

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadDraft(caseTypeId: string, versionId: string): CaseTypeDefinition | null {
  try {
    const raw = store()?.getItem(draftKey(caseTypeId, versionId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const candidate = parsed as Partial<CaseTypeDefinition>;
    if (
      !candidate.intake ||
      !Array.isArray(candidate.outcomes) ||
      !Array.isArray(candidate.tools)
    ) {
      return null;
    }
    return candidate as CaseTypeDefinition;
  } catch {
    return null;
  }
}

export function saveDraft(caseTypeId: string, versionId: string, draft: CaseTypeDefinition) {
  try {
    store()?.setItem(draftKey(caseTypeId, versionId), JSON.stringify(draft));
  } catch {
    return;
  }
}

export function clearDraft(caseTypeId: string, versionId?: string) {
  try {
    const target = store();
    if (!target) return;
    if (versionId) {
      target.removeItem(draftKey(caseTypeId, versionId));
      return;
    }
    const stale: string[] = [];
    for (let i = 0; i < target.length; i += 1) {
      const key = target.key(i);
      if (key?.startsWith(`${PREFIX}${caseTypeId}.`)) stale.push(key);
    }
    stale.forEach((key) => target.removeItem(key));
  } catch {
    return;
  }
}
