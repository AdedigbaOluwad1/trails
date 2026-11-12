import { describe, expect, it } from 'vitest';
import { caseTabFor, stateQueryFor } from './case-tabs';

describe('case tabs', () => {
  it('sends both states for Needs review and none for All', () => {
    expect(stateQueryFor(caseTabFor('needs_review'))).toBe('awaiting_review,escalated');
    expect(stateQueryFor(caseTabFor('all'))).toBeUndefined();
    expect(stateQueryFor(caseTabFor('escalated'))).toBe('escalated');
  });

  it('falls back to All for an unknown or missing tab', () => {
    expect(caseTabFor(null).value).toBe('all');
    expect(caseTabFor('nope').value).toBe('all');
  });
});
