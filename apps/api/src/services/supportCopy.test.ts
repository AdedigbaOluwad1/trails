import { CASE_STATES } from '@trails/shared';
import { describe, expect, it } from 'vitest';
import { draftReply, supportStatus } from './supportCopy';

const NOW = Date.UTC(2026, 10, 19, 12);
const INTERNAL =
  /needs_review|auto_resolve|disposition|awaiting_review|_|\btool\b|reverse_debit|outcome|confidence|agent|model|compliance|AML|sanction|hold/i;

const reply = (state: (typeof CASE_STATES)[number], sensitive = false, dueAt = NOW + 86_400_000) =>
  draftReply({
    state,
    sensitive,
    reference: 'REF-1001',
    caseTypeName: 'Failed withdrawal',
    dueAt,
    now: NOW,
  });

describe('support copy', () => {
  it.each(CASE_STATES.flatMap((state) => [[state, false] as const, [state, true] as const]))(
    '%s (sensitive %s) has customer-safe status, next step, owner and reply',
    (state, sensitive) => {
      const status = supportStatus(state, sensitive);
      for (const text of [status.status_text, status.next_step, status.owner]) {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(INTERNAL);
      }
      const text = reply(state, sensitive).replace('REF-1001', 'REF');
      expect(text).not.toMatch(INTERNAL);
      expect(text).toContain('REF');
    },
  );

  it('never promises a refund, reversal or credit in any state', () => {
    for (const state of CASE_STATES) {
      for (const sensitive of [false, true]) {
        expect(reply(state, sensitive)).not.toMatch(
          /refund|revers|credit|money back|returning|approved|we will pay|will be paid/i,
        );
      }
    }
  });

  it('is the same neutral text for every state of a sensitive case', () => {
    const texts = new Set(CASE_STATES.map((state) => reply(state, true)));
    expect(texts.size).toBe(1);
    expect(new Set(CASE_STATES.map((s) => supportStatus(s, true).status_text)).size).toBe(1);
  });

  it('names the deadline day in Lagos time, or says as soon as we can once it has passed', () => {
    expect(reply('investigating')).toContain('by Friday 20 November');
    expect(reply('investigating', false, NOW - 1000)).toContain('as soon as we can');
  });
});
