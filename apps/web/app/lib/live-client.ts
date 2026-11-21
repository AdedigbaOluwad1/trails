import { useEffect, useSyncExternalStore } from 'react';
import { createLive, noticeTouches, type LiveNotice, type LiveSocket } from './live';
import { queryClient } from './query-client';

export const LIVE_FALLBACK_MS = 60_000;
let pending: LiveNotice[] = [];
let queued = false;

function refresh(notices: LiveNotice[]) {
  pending.push(...notices);
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    const batch = pending;
    pending = [];
    queued = false;
    void queryClient.invalidateQueries({
      predicate: (query) => batch.some((notice) => noticeTouches(notice, query.queryKey)),
    });
  });
}

export const live = createLive({
  url: () => {
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${scheme}://${window.location.host}/api/v1/live`;
  },
  open: (url) => new WebSocket(url) as unknown as LiveSocket,
  onNotices: refresh,
  onResync: (channels) => refresh(channels.map((channel) => ({ channel }))),
});

if (typeof window !== 'undefined') {
  const wake = () => {
    if (document.visibilityState === 'visible') live.wake();
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);
}

export function pollEvery(ms: number) {
  return live.connected() ? LIVE_FALLBACK_MS : ms;
}

export function useLiveChannel(channel: string | null | undefined) {
  useEffect(() => (channel ? live.subscribe(channel) : undefined), [channel]);
}

export function useLiveConnected() {
  return useSyncExternalStore(live.onStatus, live.connected, () => false);
}
