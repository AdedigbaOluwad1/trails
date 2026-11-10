import type { ConnectionAuthType } from '@trails/shared';

export function credentialHeaders(
  authType: ConnectionAuthType,
  secret: string | null,
  headerName: string | null,
): Record<string, string> {
  if (authType === 'none' || secret === null) return {};
  if (authType === 'bearer') return { authorization: `Bearer ${secret}` };
  if (authType === 'basic') return { authorization: `Basic ${btoa(secret)}` };
  return headerName ? { [headerName.toLowerCase()]: secret } : {};
}
