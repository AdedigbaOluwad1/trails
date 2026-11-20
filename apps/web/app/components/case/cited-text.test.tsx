import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CitedText, splitCitations } from './cited-text';

describe('splitCitations', () => {
  it('pulls step references out of the text', () => {
    expect(splitCitations('Confirmed on chain (S2), no record (S3).')).toEqual([
      { text: 'Confirmed on chain ', ref: null },
      { text: 'S2', ref: 'S2' },
      { text: ', no record ', ref: null },
      { text: 'S3', ref: 'S3' },
      { text: '.', ref: null },
    ]);
  });

  it('keeps bare references that are not in brackets', () => {
    expect(splitCitations('See S4 for the address').map((part) => part.ref)).toEqual([
      null,
      'S4',
      null,
    ]);
  });

  it('leaves words that only look like references alone', () => {
    expect(splitCitations('USD2 and S2S transfers')).toEqual([
      { text: 'USD2 and S2S transfers', ref: null },
    ]);
  });
});

describe('CitedText', () => {
  it('links each reference to that step in the case trace', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CitedText
          text="Confirmed on chain (S2)."
          stepHref={(ref) => `/dashboard/cases/c1?step=${ref}`}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('href="/dashboard/cases/c1?step=S2"');
    expect(html).toContain('Source S2: open this step in the trace');
  });
});
