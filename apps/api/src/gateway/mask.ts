export function maskAccount(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? `****${digits.slice(-4)}` : '****';
}

export function maskText(value: string): string {
  return value.length > 4 ? `****${value.slice(-4)}` : '****';
}

export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  const first = parts[0] as string;
  const last = parts.length > 1 ? (parts[parts.length - 1] as string) : '';
  return last ? `${first} ${last.charAt(0)}.` : first;
}

export function untrusted(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  const cleaned = text.replace(/<\/?\s*untrusted\s*>/gi, '');
  return `<untrusted>${cleaned}</untrusted>`;
}

export function isoTime(ms: number): string {
  return new Date(ms).toISOString();
}
