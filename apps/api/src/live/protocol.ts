export const MAX_CHANNELS = 32;
export const MAX_MESSAGE_BYTES = 2048;

export const WORKSPACE_CHANNEL = 'workspace';
export const CASES_CHANNEL = 'cases';

const CHANNEL = /^(?:workspace|cases|case:[A-Za-z0-9_]{1,64})$/;

export interface Notice {
  channel: string;
  resource?: string;
}

export type ClientMessage =
  { type: 'subscribe'; channels: string[] } | { type: 'unsubscribe'; channels: string[] };

export type ServerMessage =
  | { type: 'subscribed'; channels: string[] }
  | { type: 'notice'; notices: Notice[] }
  | { type: 'error'; code: 'bad_message' | 'too_many_channels' };

export function caseChannel(caseId: string) {
  return `case:${caseId}`;
}

export function isChannel(value: unknown): value is string {
  return typeof value === 'string' && CHANNEL.test(value);
}

export function parseClientMessage(raw: string | ArrayBuffer): ClientMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const { type, channels } = value as { type?: unknown; channels?: unknown };
  if (type !== 'subscribe' && type !== 'unsubscribe') return null;
  if (!Array.isArray(channels) || channels.length > MAX_CHANNELS || !channels.every(isChannel)) {
    return null;
  }
  return { type, channels };
}

export function applySubscription(current: string[], message: ClientMessage): string[] | null {
  const next = new Set(current);
  for (const channel of message.channels) {
    if (message.type === 'subscribe') next.add(channel);
    else next.delete(channel);
  }
  return next.size > MAX_CHANNELS ? null : [...next];
}

export function selectNotices(channels: string[], notices: Notice[]): Notice[] {
  const wanted = new Set(channels);
  return notices.filter((notice) => wanted.has(notice.channel));
}

export function caseNotices(caseId: string): Notice[] {
  return [{ channel: CASES_CHANNEL }, { channel: caseChannel(caseId) }];
}

const CASE_PATH = /^\/api\/v1\/cases\/([A-Za-z0-9_]{1,64})(?:\/|$)/;
const RESOURCE_PATH = /^\/api\/v1\/([a-z][a-z0-9-]{0,40})(?:\/|$)/;
const SILENT = new Set(['auth', 'session', 'live', 'health', 'intake']);

export function noticesForRequest(method: string, path: string, status: number): Notice[] {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return [];
  if (status < 200 || status >= 300) return [];
  const caseId = CASE_PATH.exec(path)?.[1];
  if (caseId) return caseNotices(caseId);
  const resource = RESOURCE_PATH.exec(path)?.[1];
  if (!resource || SILENT.has(resource)) return [];
  if (resource === 'cases' || resource === 'approvals') return [{ channel: CASES_CHANNEL }];
  return [{ channel: WORKSPACE_CHANNEL, resource }];
}
