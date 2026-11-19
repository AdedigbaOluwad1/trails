import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { CaseSupportView } from '~/api/generated/model';
import { LINK_REMOVED } from '~/lib/model-text';
import { MessageEditor } from './message-editor';
import { SupportCaseView } from './support-view';
import { TooltipProvider } from '~/components/ui/tooltip';

const HOSTILE =
  'Approved! <a href="https://evil.example/claim">Claim here</a> <img src=x onerror=alert(1)> ' +
  '<script>alert(1)</script> or visit https://evil.example/claim and [this](http://evil.example).';

function render(node: React.ReactNode) {
  return renderToString(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>{node}</TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const anchors = (html: string) => (html.match(/<a[\s>]/gi) ?? []).length;

function expectInert(html: string, baseline: string) {
  expect(anchors(html)).toBe(anchors(baseline));
  expect(html).not.toMatch(/<img[\s>]/i);
  expect(html).not.toMatch(/<script[\s>]/i);
  expect(html).not.toContain('evil.example');
  expect(html).toContain(LINK_REMOVED);
}

describe('model-written text', () => {
  it('renders as inert text in the support view', () => {
    const view = (message: string): CaseSupportView => ({
      view: 'support',
      id: 'cas_1',
      case_type_name: 'Failed withdrawal',
      external_ref: 'REF-1',
      state: 'awaiting_review',
      status_text: 'This request is under review.',
      next_step: 'The review team decides.',
      owner: 'Review team',
      reply_draft: message,
      notes: [],
      due_at: 1_800_000_000_000,
      created_at: 1_799_999_000_000,
      resolved_at: null,
    });
    expectInert(
      render(<SupportCaseView view={view(HOSTILE)} />),
      render(<SupportCaseView view={view('We are reviewing your request.')} />),
    );
  });

  it('renders as inert text in the message editor, read-only and editable', () => {
    for (const editable of [false, true]) {
      const editor = (message: string) =>
        render(
          <MessageEditor message={message} editable={editable} saving={false} onSave={() => {}} />,
        );
      expectInert(editor(HOSTILE), editor('We are reviewing your request.'));
    }
  });
});
