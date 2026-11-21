import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEARTBEAT_MS,
  IDLE_CLOSE_MS,
  PONG_TIMEOUT_MS,
  backoffMs,
  createLive,
  noticeTouches,
  type LiveNotice,
  type LiveSocket,
} from './live';

class FakeSocket implements LiveSocket {
  readyState = 0;
  sent: string[] = [];
  onopen: LiveSocket['onopen'] = null;
  onmessage: LiveSocket['onmessage'] = null;
  onclose: LiveSocket['onclose'] = null;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(data: unknown) {
    this.onmessage?.({ data });
  }
  messages() {
    return this.sent.filter((s) => s !== 'ping').map((s) => JSON.parse(s) as unknown);
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const notices: LiveNotice[][] = [];
  const resyncs: string[][] = [];
  const live = createLive({
    url: () => 'ws://test/api/v1/live',
    open: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    onNotices: (batch) => notices.push(batch),
    onResync: (channels) => resyncs.push(channels),
    random: () => 0,
  });
  return { live, sockets, notices, resyncs };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createLive', () => {
  it('opens one socket for many channels and subscribes once each', () => {
    const { live, sockets } = setup();
    live.subscribe('cases');
    live.subscribe('case:a');
    live.subscribe('case:a');
    expect(sockets).toHaveLength(1);
    sockets[0]!.accept();
    expect(live.connected()).toBe(true);
    expect(sockets[0]!.messages()).toEqual([{ type: 'subscribe', channels: ['cases', 'case:a'] }]);
    live.subscribe('workspace');
    expect(sockets[0]!.messages().at(-1)).toEqual({ type: 'subscribe', channels: ['workspace'] });
  });

  it('unsubscribes only when the last holder releases a channel', () => {
    const { live, sockets } = setup();
    const first = live.subscribe('case:a');
    const second = live.subscribe('case:a');
    live.subscribe('cases');
    sockets[0]!.accept();
    first();
    first();
    expect(sockets[0]!.messages()).toHaveLength(1);
    second();
    expect(sockets[0]!.messages().at(-1)).toEqual({ type: 'unsubscribe', channels: ['case:a'] });
  });

  it('passes notices through and ignores anything else', () => {
    const { live, sockets, notices } = setup();
    live.subscribe('cases');
    sockets[0]!.accept();
    sockets[0]!.receive('{"type":"notice","notices":[{"channel":"cases"}]}');
    sockets[0]!.receive('{"type":"subscribed","channels":["cases"]}');
    sockets[0]!.receive('garbage');
    expect(notices).toEqual([[{ channel: 'cases' }]]);
  });

  it('reconnects with backoff, resubscribes and asks for a resync', () => {
    const { live, sockets, resyncs } = setup();
    live.subscribe('cases');
    sockets[0]!.accept();
    sockets[0]!.close();
    expect(live.connected()).toBe(false);
    vi.advanceTimersByTime(backoffMs(0, () => 0));
    expect(sockets).toHaveLength(2);
    sockets[1]!.accept();
    expect(sockets[1]!.messages()).toEqual([{ type: 'subscribe', channels: ['cases'] }]);
    expect(resyncs).toEqual([['cases']]);
  });

  it('drops a socket that stops answering pings', () => {
    const { live, sockets } = setup();
    live.subscribe('cases');
    sockets[0]!.accept();
    vi.advanceTimersByTime(HEARTBEAT_MS);
    expect(sockets[0]!.sent).toContain('ping');
    sockets[0]!.receive('pong');
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(live.connected()).toBe(true);
    vi.advanceTimersByTime(HEARTBEAT_MS - PONG_TIMEOUT_MS + PONG_TIMEOUT_MS);
    expect(live.connected()).toBe(false);
  });

  it('closes the socket once nothing is subscribed', () => {
    const { live, sockets } = setup();
    const release = live.subscribe('cases');
    sockets[0]!.accept();
    release();
    vi.advanceTimersByTime(IDLE_CLOSE_MS);
    expect(live.connected()).toBe(false);
    expect(sockets[0]!.readyState).toBe(3);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('reconnects at once when the window wakes instead of waiting out the backoff', () => {
    const { live, sockets, resyncs } = setup();
    live.subscribe('cases');
    sockets[0]!.accept();
    sockets[0]!.close();
    live.wake();
    expect(sockets).toHaveLength(2);
    sockets[1]!.accept();
    expect(resyncs).toEqual([['cases']]);
  });

  it('checks a live socket and catches up when the window wakes', () => {
    const { live, sockets, resyncs } = setup();
    live.subscribe('case:a');
    sockets[0]!.accept();
    live.wake();
    expect(sockets[0]!.sent).toContain('ping');
    expect(resyncs).toEqual([['case:a']]);
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(live.connected()).toBe(false);
  });

  it('does nothing on wake when nothing is subscribed', () => {
    const { live, sockets } = setup();
    live.wake();
    expect(sockets).toHaveLength(0);
  });

  it('tells listeners when the connection state changes', () => {
    const { live, sockets } = setup();
    const seen: boolean[] = [];
    live.onStatus(() => seen.push(live.connected()));
    live.subscribe('cases');
    sockets[0]!.accept();
    sockets[0]!.close();
    expect(seen).toEqual([true, false]);
  });
});

describe('backoffMs', () => {
  it('grows and is capped at ten seconds', () => {
    expect(backoffMs(0, () => 1)).toBe(1_000);
    expect(backoffMs(3, () => 1)).toBe(8_000);
    expect(backoffMs(20, () => 1)).toBe(10_000);
    expect(backoffMs(0, () => 0)).toBe(500);
  });
});

describe('noticeTouches', () => {
  it('maps the cases channel to lists and summaries, not single cases', () => {
    const notice = { channel: 'cases' };
    expect(noticeTouches(notice, ['/api/v1/cases', { page: 1 }])).toBe(true);
    expect(noticeTouches(notice, ['/api/v1/approvals', { state: 'awaiting_approval' }])).toBe(true);
    expect(noticeTouches(notice, ['overview'])).toBe(true);
    expect(noticeTouches(notice, ['/api/v1/cases/cas_1'])).toBe(false);
    expect(noticeTouches(notice, ['/api/v1/tools'])).toBe(false);
  });

  it('maps a case channel to that case and its trace only', () => {
    const notice = { channel: 'case:cas_1' };
    expect(noticeTouches(notice, ['/api/v1/cases/cas_1'])).toBe(true);
    expect(noticeTouches(notice, ['/api/v1/cases/cas_1/trace'])).toBe(true);
    expect(noticeTouches(notice, ['/api/v1/cases/cas_12'])).toBe(false);
    expect(noticeTouches(notice, ['/api/v1/cases'])).toBe(false);
  });

  it('maps workspace notices by resource', () => {
    expect(noticeTouches({ channel: 'workspace', resource: 'tools' }, ['/api/v1/tools'])).toBe(
      true,
    );
    expect(noticeTouches({ channel: 'workspace', resource: 'config' }, ['profiles'])).toBe(true);
    expect(noticeTouches({ channel: 'workspace', resource: 'tools' }, ['/api/v1/cases'])).toBe(
      false,
    );
    expect(noticeTouches({ channel: 'workspace' }, ['/api/v1/tools'])).toBe(false);
  });
});
