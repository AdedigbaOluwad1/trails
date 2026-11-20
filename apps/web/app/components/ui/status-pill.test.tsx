import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusPill } from '~/components/ui/status-pill';

describe('StatusPill', () => {
  it('says the case is waiting for approval when the rules resolved it and only a sign-off is left', () => {
    const html = renderToStaticMarkup(<StatusPill status="awaiting_review" approval="waiting" />);
    expect(html).toContain('Waiting for approval');
    expect(html).not.toContain('Needs review');
  });

  it('says the approval is being applied once a person has said yes', () => {
    const html = renderToStaticMarkup(<StatusPill status="awaiting_review" approval="applying" />);
    expect(html).toContain('Applying approval');
    expect(html).not.toContain('Needs review');
  });

  it('keeps needs review for cases the rules sent to a person', () => {
    expect(renderToStaticMarkup(<StatusPill status="awaiting_review" />)).toContain('Needs review');
  });

  it('ignores the approval state outside review', () => {
    expect(renderToStaticMarkup(<StatusPill status="resolved" approval="applying" />)).toContain(
      'Resolved',
    );
  });
});
