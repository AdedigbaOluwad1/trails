import { describe, expect, it } from 'vitest';
import { shortcutFor } from './case-shortcuts';

const plain = { ctrlKey: false, metaKey: false, altKey: false };
const all = { approve: true, override: true, escalate: true };

describe('case shortcuts', () => {
  it('maps a, o and e, in either case', () => {
    expect(shortcutFor({ key: 'a', ...plain }, all)).toBe('approve');
    expect(shortcutFor({ key: 'O', ...plain }, all)).toBe('override');
    expect(shortcutFor({ key: 'e', ...plain }, all)).toBe('escalate');
  });

  it('ignores other keys and keys held with a modifier', () => {
    expect(shortcutFor({ key: 'x', ...plain }, all)).toBeNull();
    expect(shortcutFor({ key: 'a', ...plain, metaKey: true }, all)).toBeNull();
    expect(shortcutFor({ key: 'e', ...plain, ctrlKey: true }, all)).toBeNull();
  });

  it('does nothing for an action the person cannot take', () => {
    expect(shortcutFor({ key: 'o', ...plain }, { ...all, override: false })).toBeNull();
    expect(shortcutFor({ key: 'a', ...plain }, { ...all, approve: false })).toBeNull();
  });
});
