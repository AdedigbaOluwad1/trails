import { useRef } from 'react';

export function useFresh(keys: readonly string[] | null): (key: string) => boolean {
  const seen = useRef<Set<string> | null>(null);
  if (seen.current === null && keys !== null) seen.current = new Set(keys);
  return (key: string) => seen.current !== null && !seen.current.has(key);
}
