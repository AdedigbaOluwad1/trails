import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { CaseSupportView } from '~/api/generated/model';
import { mockFetch } from '~/mocks/handlers';
import { SupportCaseView } from './support-view';
import { TooltipProvider } from '~/components/ui/tooltip';

const view: CaseSupportView = {
  view: 'support',
  id: 'cas_1001',
  case_type_name: 'Failed withdrawal',
  external_ref: 'REF-1001',
  state: 'awaiting_review',
  status_text: "We've checked the records and a specialist is reviewing the result.",
  next_step: 'A disputes analyst confirms the result before anything changes.',
  owner: 'Disputes team',
  reply_draft: 'We are checking your withdrawal and will update you by Friday.',
  notes: [],
  due_at: Date.now() + 1000,
  created_at: Date.now() - 1000,
  resolved_at: null,
};

describe('support case view', () => {
  it('renders status and message and nothing from the investigation', () => {
    const html = renderToString(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <TooltipProvider>
            <SupportCaseView view={view} />
          </TooltipProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ).toLowerCase();
    expect(html).toContain('we are checking your withdrawal');
    expect(html).toContain('a specialist is reviewing the result');
    expect(html).toContain('disputes team');
    expect(html).toContain('copy reply');
    for (const forbidden of [
      'evidence',
      'trace',
      'confidence',
      'tool',
      'investigation',
      'intake',
      'needs_review',
      'awaiting_review',
      'disposition',
      'outcome',
    ]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it('is what the mock API returns to support, with only the allowed keys', async () => {
    const result = await mockFetch<Record<string, unknown>>('/api/v1/cases/cas_1001', {
      headers: { 'x-dev-user': 'support@acme.test' },
    });
    expect(Object.keys(result).sort()).toEqual(Object.keys(view).sort());
    expect(JSON.stringify(result)).not.toMatch(/evidence|investigation|intake|confidence/);
  });

  it('refuses the trace to support', async () => {
    await expect(
      mockFetch('/api/v1/cases/cas_1001/trace', { headers: { 'x-dev-user': 'support@acme.test' } }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
