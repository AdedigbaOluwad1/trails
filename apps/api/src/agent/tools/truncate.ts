import type { ToolData } from './types';

export const MAX_OUTPUT_BYTES = 4096;

const encoder = new TextEncoder();

function size(value: unknown) {
  return encoder.encode(JSON.stringify(value)).length;
}

export function truncateOutput(data: ToolData, maxBytes = MAX_OUTPUT_BYTES): ToolData {
  if (size(data) <= maxBytes) return data;

  const copy: ToolData = { ...data };

  while (size({ ...copy, truncated: true }) > maxBytes) {
    const longest = Object.entries(copy)
      .filter(([, value]) => Array.isArray(value) && value.length > 0)
      .sort((a, b) => (b[1] as unknown[]).length - (a[1] as unknown[]).length)[0];
    if (!longest) break;
    const [key, value] = longest;
    copy[key] = (value as unknown[]).slice(0, -1);
  }

  const result: ToolData = { ...copy, truncated: true };
  if (size(result) <= maxBytes) return result;
  return { truncated: true, note: 'Output was too large and was dropped. Narrow the request.' };
}
