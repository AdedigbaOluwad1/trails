import { useEffect } from 'react';

export type CaseShortcut = 'approve' | 'override' | 'escalate';

export interface ShortcutContext {
  approve: boolean;
  override: boolean;
  escalate: boolean;
}

const KEYS: Record<string, CaseShortcut> = { a: 'approve', o: 'override', e: 'escalate' };

export function shortcutFor(
  event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  allowed: ShortcutContext,
): CaseShortcut | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const shortcut = KEYS[event.key.toLowerCase()];
  return shortcut && allowed[shortcut] ? shortcut : null;
}

export function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('[role="dialog"]') !== null
  );
}

export function useCaseShortcuts(
  allowed: ShortcutContext,
  onShortcut: (shortcut: CaseShortcut) => void,
) {
  const { approve, override, escalate } = allowed;
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      const shortcut = shortcutFor(event, { approve, override, escalate });
      if (!shortcut) return;
      event.preventDefault();
      onShortcut(shortcut);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [approve, override, escalate, onShortcut]);
}
