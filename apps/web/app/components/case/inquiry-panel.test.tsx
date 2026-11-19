import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Action } from '~/api/generated/model';
import { InquiryPanel } from './inquiry-panel';

const NOW = Date.UTC(2026, 10, 19, 12);

const action = (over: Partial<Action> = {}): Action => ({
  id: 'act_1',
  case_id: 'cas_1',
  case_ref: 'REF-1',
  investigation_id: 'inv_1',
  action_key: 'ask_receiving_bank',
  kind: 'internal',
  outcome: 'ask_receiving_bank',
  state: 'sent',
  shadow: false,
  amount_minor: 500000,
  currency: 'NGN',
  requires_approval: true,
  payload: { transaction_id: 'txn_1', amount_minor: 500000, follow_up_by: NOW - 1000 },
  payload_hash: 'a'.repeat(64),
  evidence_summary: '',
  inquiry: {
    party: 'the receiving bank',
    question: 'Please confirm whether this transfer was credited.',
    answers: ['confirmed_credited', 'confirmed_not_credited', 'no_response'],
  },
  events: [],
  created_at: NOW - 86_400_000,
  updated_at: NOW - 86_400_000,
  ...over,
});

const render = (a: Action, canAnswer = true) =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <InquiryPanel action={a} caseId="cas_1" canAnswer={canAnswer} now={NOW} />
    </QueryClientProvider>,
  ).replaceAll('<!-- -->', '');

describe('InquiryPanel', () => {
  it('shows who to ask, what, the bound fields and that it is overdue', () => {
    const html = render(action());
    expect(html).toContain('the receiving bank');
    expect(html).toContain('Please confirm whether this transfer was credited.');
    expect(html).toContain('txn_1');
    expect(html).toContain('Overdue');
    expect(html).not.toContain('follow_up_by');
  });

  it('offers only the allowed answers to someone who may decide', () => {
    const html = render(action());
    expect(html).toContain('Record answer');
    expect(html).toContain('Confirmed not credited');
    expect(html.match(/<option/g)).toHaveLength(3);
    expect(render(action(), false)).not.toContain('Record answer');
  });

  it('shows the recorded answer once it is in', () => {
    const html = render(
      action({
        state: 'confirmed',
        events: [
          {
            id: 'ev',
            seq: 4,
            state: 'confirmed',
            actor: 'tunde@bank.example',
            reason: 'answer:confirmed_credited Called the bank at 10:15',
            payload_hash: 'a'.repeat(64),
            ledger_entry_id: null,
            created_at: NOW,
          },
        ],
      }),
    );
    expect(html).toContain('Answer recorded');
    expect(html).toContain('Confirmed credited');
    expect(html).toContain('Called the bank at 10:15');
    expect(html).not.toContain('Record answer');
  });
});
