import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReplyActions } from './reply-actions';

describe('ReplyActions', () => {
  it('offers to copy the reply and shows sending as coming soon', () => {
    const html = renderToStaticMarkup(<ReplyActions text="Hi Amaka" />);
    expect(html).toContain('Copy reply');
    expect(html).toContain('Send to customer');
    expect(html).toContain('Coming soon');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Send to customer/);
  });
});
