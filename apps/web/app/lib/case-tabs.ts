import type { CaseState } from '~/api/generated/model';

export interface CaseTab {
  value: string;
  label: string;
  states: CaseState[];
}

export const NEEDS_REVIEW_STATES: CaseState[] = ['awaiting_review', 'escalated'];

export const CASE_TABS: CaseTab[] = [
  { value: 'all', label: 'All', states: [] },
  { value: 'needs_review', label: 'Needs review', states: NEEDS_REVIEW_STATES },
  { value: 'escalated', label: 'Escalated', states: ['escalated'] },
  { value: 'investigating', label: 'Investigating', states: ['investigating'] },
  { value: 'resolved', label: 'Resolved', states: ['resolved'] },
  { value: 'failed', label: 'Failed', states: ['failed'] },
];

export function caseTabFor(value: string | null): CaseTab {
  return CASE_TABS.find((tab) => tab.value === value) ?? CASE_TABS[0]!;
}

export function stateQueryFor(tab: CaseTab): string | undefined {
  return tab.states.length > 0 ? tab.states.join(',') : undefined;
}
