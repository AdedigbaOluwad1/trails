export function parseJsonc(text: string): Record<string, unknown> {
  const cleaned = text.replace(/,(\s*[}\]])/g, '$1');
  const value: unknown = JSON.parse(cleaned);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a JSON object');
  }
  return value as Record<string, unknown>;
}
