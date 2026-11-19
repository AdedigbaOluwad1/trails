const LINK_PATTERN =
  /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)[^\s<>"'`]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|ng|co|app|xyz|info|link|me|biz|online|site|top|ly|gl|to|cc|ru|cn|tk)\b(?:\/[^\s<>"'`]*)?/gi;

export const LINK_REMOVED = '[link removed]';

export function inertText(text: string): string;
export function inertText(text: string | null | undefined): string | null;
export function inertText(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  return text.replace(LINK_PATTERN, LINK_REMOVED);
}
