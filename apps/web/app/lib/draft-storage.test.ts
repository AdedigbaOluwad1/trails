import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseTypeDefinition } from '~/api/generated/model';
import { clearDraft, draftKey, loadDraft, saveDraft } from './draft-storage';

const memory = () => {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
};

const definition = {
  key: 'card-chargeback',
  name: 'Card chargeback',
  instructions: 'Check the transaction.',
  sla_hours: 48,
  intake: { fields: [] },
  tools: [],
  outcomes: [],
  actions: [],
  rules: [],
} as unknown as CaseTypeDefinition;

describe('draft storage', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: memory() });
  });

  it('round-trips a draft per case type and version', () => {
    saveDraft('ct_1', 'ctv_1', definition);
    expect(loadDraft('ct_1', 'ctv_1')?.name).toBe('Card chargeback');
    expect(loadDraft('ct_1', 'ctv_2')).toBeNull();
    expect(loadDraft('ct_2', 'ctv_1')).toBeNull();
  });

  it('ignores corrupt or malformed entries', () => {
    window.localStorage.setItem(draftKey('ct_1', 'ctv_1'), '{not json');
    expect(loadDraft('ct_1', 'ctv_1')).toBeNull();
    window.localStorage.setItem(draftKey('ct_1', 'ctv_1'), '[1,2]');
    expect(loadDraft('ct_1', 'ctv_1')).toBeNull();
    window.localStorage.setItem(draftKey('ct_1', 'ctv_1'), '{"name":"x"}');
    expect(loadDraft('ct_1', 'ctv_1')).toBeNull();
  });

  it('clears one version or every version of a case type', () => {
    saveDraft('ct_1', 'ctv_1', definition);
    saveDraft('ct_1', 'ctv_2', definition);
    saveDraft('ct_2', 'ctv_1', definition);
    clearDraft('ct_1', 'ctv_1');
    expect(loadDraft('ct_1', 'ctv_1')).toBeNull();
    expect(loadDraft('ct_1', 'ctv_2')).not.toBeNull();
    clearDraft('ct_1');
    expect(loadDraft('ct_1', 'ctv_2')).toBeNull();
    expect(loadDraft('ct_2', 'ctv_1')).not.toBeNull();
  });

  it('does nothing when storage throws', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('blocked');
      },
    });
    expect(() => saveDraft('ct_1', 'ctv_1', definition)).not.toThrow();
    expect(loadDraft('ct_1', 'ctv_1')).toBeNull();
    expect(() => clearDraft('ct_1')).not.toThrow();
  });
});
