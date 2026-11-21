export interface LiveNotice {
  channel: string;
  resource?: string;
}

export interface LiveSocket {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface LiveOptions {
  url: () => string;
  open: (url: string) => LiveSocket;
  onNotices: (notices: LiveNotice[]) => void;
  onResync: (channels: string[]) => void;
  random?: () => number;
}

export const HEARTBEAT_MS = 25_000;
export const PONG_TIMEOUT_MS = 10_000;
export const IDLE_CLOSE_MS = 5_000;
export const MAX_BACKOFF_MS = 10_000;

const OPEN = 1;

export function backoffMs(attempt: number, random: () => number) {
  const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(attempt, 5));
  return Math.round(base / 2 + (base / 2) * random());
}

export function createLive(options: LiveOptions) {
  const random = options.random ?? Math.random;
  const counts = new Map<string, number>();
  const listeners = new Set<() => void>();
  let socket: LiveSocket | null = null;
  let connected = false;
  let openedBefore = false;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let pong: ReturnType<typeof setTimeout> | undefined;

  function setConnected(next: boolean) {
    if (connected === next) return;
    connected = next;
    for (const listener of listeners) listener();
  }

  function post(type: 'subscribe' | 'unsubscribe', channels: string[]) {
    if (socket?.readyState === OPEN && channels.length) {
      socket.send(JSON.stringify({ type, channels }));
    }
  }

  function stopTimers() {
    clearInterval(heartbeat);
    clearTimeout(pong);
    heartbeat = undefined;
    pong = undefined;
  }

  function probe(current: LiveSocket) {
    if (current.readyState !== OPEN) return;
    current.send('ping');
    clearTimeout(pong);
    pong = setTimeout(() => current.close(), PONG_TIMEOUT_MS);
  }

  function wake() {
    if (counts.size === 0) return;
    if (socket?.readyState === OPEN) {
      probe(socket);
      options.onResync([...counts.keys()]);
      return;
    }
    if (socket) return;
    attempt = 0;
    connect();
  }

  function connect() {
    clearTimeout(retry);
    retry = undefined;
    if (socket || counts.size === 0) return;
    const current = options.open(options.url());
    socket = current;
    current.onopen = () => {
      attempt = 0;
      setConnected(true);
      post('subscribe', [...counts.keys()]);
      if (openedBefore) options.onResync([...counts.keys()]);
      openedBefore = true;
      heartbeat = setInterval(() => probe(current), HEARTBEAT_MS);
    };
    current.onmessage = (event) => {
      if (event.data === 'pong') {
        clearTimeout(pong);
        return;
      }
      if (typeof event.data !== 'string') return;
      try {
        const message = JSON.parse(event.data) as { type?: string; notices?: LiveNotice[] };
        if (message.type === 'notice' && Array.isArray(message.notices)) {
          options.onNotices(message.notices);
        }
      } catch {
        return;
      }
    };
    current.onclose = () => {
      if (socket !== current) return;
      socket = null;
      stopTimers();
      setConnected(false);
      if (counts.size === 0) return;
      retry = setTimeout(connect, backoffMs(attempt, random));
      attempt += 1;
    };
  }

  function disconnect() {
    clearTimeout(retry);
    retry = undefined;
    stopTimers();
    const current = socket;
    socket = null;
    setConnected(false);
    if (current) {
      current.onclose = null;
      current.close();
    }
  }

  function subscribe(channel: string) {
    clearTimeout(idle);
    idle = undefined;
    const count = counts.get(channel) ?? 0;
    counts.set(channel, count + 1);
    if (count === 0) post('subscribe', [channel]);
    connect();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (counts.get(channel) ?? 1) - 1;
      if (left > 0) {
        counts.set(channel, left);
        return;
      }
      counts.delete(channel);
      post('unsubscribe', [channel]);
      if (counts.size === 0) {
        idle = setTimeout(() => {
          if (counts.size === 0) disconnect();
        }, IDLE_CLOSE_MS);
      }
    };
  }

  return {
    subscribe,
    wake,
    connected: () => connected,
    onStatus(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    channels: () => [...counts.keys()],
  };
}

export type Live = ReturnType<typeof createLive>;

const CASE_SUMMARY_KEYS = new Set(['overview', 'metrics', 'insights']);
const RESOURCE_KEYS: Record<string, string[]> = {
  team: ['team'],
  config: ['config', 'profiles'],
};

function under(head: string, path: string) {
  return head === path || head.startsWith(`${path}/`);
}

export function noticeTouches(notice: LiveNotice, queryKey: readonly unknown[]) {
  const head = queryKey[0];
  if (typeof head !== 'string') return false;
  if (notice.channel === 'cases') {
    return (
      head === '/api/v1/cases' || under(head, '/api/v1/approvals') || CASE_SUMMARY_KEYS.has(head)
    );
  }
  if (notice.channel.startsWith('case:')) {
    return under(head, `/api/v1/cases/${notice.channel.slice(5)}`);
  }
  if (notice.channel === 'workspace' && notice.resource) {
    return (
      under(head, `/api/v1/${notice.resource}`) ||
      (RESOURCE_KEYS[notice.resource]?.includes(head) ?? false)
    );
  }
  return false;
}
