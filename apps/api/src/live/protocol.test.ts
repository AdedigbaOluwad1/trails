import { describe, expect, it } from 'vitest';
import {
  MAX_CHANNELS,
  applySubscription,
  caseNotices,
  noticesForRequest,
  parseClientMessage,
  selectNotices,
} from './protocol';

describe('parseClientMessage', () => {
  it('accepts subscribe and unsubscribe with known channels', () => {
    expect(
      parseClientMessage('{"type":"subscribe","channels":["cases","case:cas_01ABC"]}'),
    ).toEqual({ type: 'subscribe', channels: ['cases', 'case:cas_01ABC'] });
    expect(parseClientMessage('{"type":"unsubscribe","channels":["workspace"]}')).toEqual({
      type: 'unsubscribe',
      channels: ['workspace'],
    });
  });

  it('rejects anything else', () => {
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseClientMessage('{"type":"publish","channels":["cases"]}')).toBeNull();
    expect(parseClientMessage('{"type":"subscribe","channels":["case:../other"]}')).toBeNull();
    expect(parseClientMessage('{"type":"subscribe","channels":"cases"}')).toBeNull();
    expect(parseClientMessage(new ArrayBuffer(4))).toBeNull();
    expect(
      parseClientMessage(`{"type":"subscribe","channels":["${'x'.repeat(3000)}"]}`),
    ).toBeNull();
  });
});

describe('applySubscription', () => {
  it('adds and removes channels without duplicates', () => {
    const added = applySubscription(['cases'], {
      type: 'subscribe',
      channels: ['cases', 'case:a'],
    });
    expect(added).toEqual(['cases', 'case:a']);
    expect(applySubscription(added!, { type: 'unsubscribe', channels: ['cases'] })).toEqual([
      'case:a',
    ]);
  });

  it('refuses to go past the channel limit', () => {
    const full = Array.from({ length: MAX_CHANNELS }, (_, i) => `case:c${i}`);
    expect(applySubscription(full, { type: 'subscribe', channels: ['case:extra'] })).toBeNull();
    expect(applySubscription(full, { type: 'subscribe', channels: ['case:c0'] })).toEqual(full);
  });
});

describe('selectNotices', () => {
  it('keeps only notices for subscribed channels', () => {
    expect(selectNotices(['case:a'], caseNotices('a'))).toEqual([{ channel: 'case:a' }]);
    expect(selectNotices(['case:b'], caseNotices('a'))).toEqual([]);
  });
});

describe('noticesForRequest', () => {
  it('says nothing for reads and failed writes', () => {
    expect(noticesForRequest('GET', '/api/v1/cases', 200)).toEqual([]);
    expect(noticesForRequest('POST', '/api/v1/tools', 422)).toEqual([]);
  });

  it('names the case for writes under a case', () => {
    expect(noticesForRequest('POST', '/api/v1/cases/cas_1/escalate', 200)).toEqual([
      { channel: 'cases' },
      { channel: 'case:cas_1' },
    ]);
  });

  it('uses the cases channel for case and approval collections', () => {
    expect(noticesForRequest('POST', '/api/v1/cases', 201)).toEqual([{ channel: 'cases' }]);
    expect(noticesForRequest('POST', '/api/v1/approvals/act_1/approve', 200)).toEqual([
      { channel: 'cases' },
    ]);
  });

  it('names the resource for other workspace writes', () => {
    expect(noticesForRequest('PATCH', '/api/v1/tools/tol_1', 200)).toEqual([
      { channel: 'workspace', resource: 'tools' },
    ]);
    expect(noticesForRequest('PUT', '/api/v1/config', 204)).toEqual([
      { channel: 'workspace', resource: 'config' },
    ]);
  });

  it('stays quiet for sign-in, session and intake paths', () => {
    expect(noticesForRequest('POST', '/api/v1/auth/login', 200)).toEqual([]);
    expect(noticesForRequest('POST', '/api/v1/intake/ie_1', 202)).toEqual([]);
  });
});
