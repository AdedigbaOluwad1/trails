import { readFileSync } from 'node:fs';
import path from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { CaseSupportView, Connection } from '~/api/generated/model';
import { SupportCaseView } from '~/components/case/support-view';
import { SecretField } from '~/components/connections/secret-field';
import { TooltipProvider } from '~/components/ui/tooltip';

const APP = path.resolve(import.meta.dirname);
const read = (file: string) => readFileSync(path.join(APP, file), 'utf8');

const LEAKS = {
  evidence: [{ claim: 'LEAK-EVIDENCE-CLAIM' }],
  trace: [{ step: 'LEAK-TRACE-STEP' }],
  tool_output: { balance: 'LEAK-TOOL-OUTPUT' },
  reasoning: 'LEAK-REASONING',
  intake: { account_number: 'LEAK-INTAKE-ACCOUNT' },
  investigation: { decision: { outcome: 'LEAK-DECISION' } },
  amount_minor: 987654321,
};

const supportView: CaseSupportView = {
  view: 'support',
  id: 'cas_123',
  case_type_name: 'Failed transfer',
  external_ref: 'REF-1',
  state: 'awaiting_review',
  status_text: "We've checked the records and a specialist is reviewing the result.",
  next_step: 'A disputes analyst confirms the result before anything changes.',
  owner: 'Disputes team',
  reply_draft: 'We are checking your transfer.',
  notes: [],
  due_at: Date.UTC(2026, 10, 12),
  created_at: Date.UTC(2026, 10, 10),
  resolved_at: null,
};

describe('support view', () => {
  it('renders no evidence, trace, tool output, reasoning, intake or amount, even if the response carried them', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <TooltipProvider>
            <SupportCaseView view={{ ...supportView, ...LEAKS } as CaseSupportView} />
          </TooltipProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('We are checking your transfer.');
    for (const leak of ['LEAK-', '987654321']) expect(html).not.toContain(leak);
  });

  it('is typed with nothing but the fields support is allowed to see', () => {
    const source = read('api/generated/model/caseSupportView.ts');
    for (const field of [
      'evidence',
      'trace',
      'tool_output',
      'reasoning',
      'intake',
      'amount_minor',
    ]) {
      expect(source).not.toMatch(new RegExp(`\\b${field}\\b\\??:`));
    }
  });

  it('is the only thing the case page renders for the support view', () => {
    const page = read('routes/case-detail.tsx');
    expect(page).toMatch(/\.view === 'support' \? \(\s*<SupportCaseView/);
  });
});

describe('secrets', () => {
  it('are never part of what the API returns for a connection', () => {
    const sample: Connection = {
      id: 'con_1',
      name: 'core-bank',
      base_url: 'https://bank.example',
      allowed_hosts: ['bank.example'],
      auth_type: 'bearer',
      test_path: null,
      auth_header_name: null,
      has_secret: true,
      secret_updated_at: 1,
      tools_using: 0,
      created_at: 1,
      updated_at: 1,
    };
    expect(Object.keys(sample)).not.toContain('secret');
    expect(read('api/generated/model/connection.ts')).not.toMatch(/\bsecret\??:/);
  });

  it('render as a password input that starts empty', () => {
    const html = renderToStaticMarkup(
      <SecretField id="s" describedBy={undefined} value="" onChange={() => undefined} />,
    );
    expect(html).toContain('type="password"');
    expect(html).not.toMatch(/value="[^"]+"/);
  });

  it('are held only in the form, which starts empty and is not seeded from a saved connection', () => {
    const page = read('routes/connections.tsx');
    expect(page).toContain("useState('')");
    expect(page).not.toMatch(/\b(connection|conn|item|row|c)\.secret\b/);
    expect(page).not.toMatch(/setSecret\((?!''|event|value)/);
  });
});
