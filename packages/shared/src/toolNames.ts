const VERBS: Record<string, string> = {
  get: 'Checked',
  fetch: 'Checked',
  lookup: 'Checked',
  check: 'Checked',
  read: 'Read',
  list: 'Listed',
  find: 'Searched for',
  search: 'Searched for',
};

const WORDS: Record<string, string> = {
  tx: 'transaction',
  txn: 'transaction',
  txs: 'transactions',
  user: 'customer',
  users: 'customers',
  id: 'ID',
  ids: 'IDs',
  nip: 'NIP',
  ach: 'ACH',
  kyc: 'KYC',
  fx: 'FX',
  usd: 'USD',
  ngn: 'NGN',
  api: 'API',
  pos: 'POS',
  atm: 'ATM',
};

function words(name: string): string[] {
  return name
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

export function toolSubject(name: string): string {
  const parts = words(name);
  if (parts.length > 0 && parts[0] && VERBS[parts[0]]) parts.shift();
  const text = parts
    .join(' ')
    .replace(/\bby hash\b/, 'for this hash')
    .split(' ')
    .map((word) => WORDS[word] ?? word)
    .join(' ');
  return text ? `the ${text}` : 'a tool';
}

export function toolTitle(name: string): string {
  const first = words(name)[0] ?? '';
  const verb = VERBS[first] ?? 'Checked';
  return `${verb} ${toolSubject(name)}`;
}

export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
