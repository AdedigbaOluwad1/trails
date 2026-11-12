import { describe, expect, it } from 'vitest';
import type { SimulationResult } from '~/api/generated/model';
import { coverage, explainEmpty } from '~/components/rules/publish-dialog';

const base: SimulationResult = {
  considered: 0,
  compared: 0,
  skipped: 0,
  limit: 100,
  flipped: 0,
  to_auto_resolve: 0,
  to_needs_review: 0,
  by_disposition: [],
  rows: [],
};

describe('simulation copy', () => {
  it('explains an empty replay when nothing has been decided', () => {
    expect(explainEmpty(base)).toMatch(/No case of this type has finished/);
  });

  it('explains an empty replay when every record was skipped', () => {
    expect(explainEmpty({ ...base, considered: 3, skipped: 3 })).toMatch(
      /3 finished investigations were found, but all of them could not be replayed/,
    );
  });

  it('states how many cases were replayed and when the limit applies', () => {
    expect(coverage({ ...base, considered: 1, compared: 1 })).toBe('Replayed 1 investigated case.');
    expect(coverage({ ...base, considered: 100, compared: 98, skipped: 2 })).toBe(
      'Replayed 98 investigated cases. 2 other cases could not be replayed. Only the most recent 100 are checked.',
    );
  });
});
