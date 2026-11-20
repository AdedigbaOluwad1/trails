import type { Currency } from '@trails/shared';
import { Money } from '~/components/ui/money';

export interface PayloadRow {
  path: string;
  label: string;
  kind: 'money' | 'code' | 'text';
  value: string | number;
}

const LABELS: Record<string, string> = {
  amount_minor: 'Amount',
  tx_hash: 'Transaction hash',
  user_id: 'Customer ID',
  case_id: 'Case ID',
  reference: 'Reference',
};

const CODE_KEY = /(^id$|_id$|hash$|reference$|address$|account|session|iban|ref$)/;

function labelFor(key: string) {
  if (LABELS[key]) return LABELS[key];
  const words = key
    .replace(/_(minor|cents|kobo)$/, '')
    .split('_')
    .filter(Boolean)
    .map((word) => (word === 'id' ? 'ID' : word));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function rowFor(path: string, key: string, value: unknown): PayloadRow {
  const label = labelFor(key);
  if (typeof value === 'number' && /(_minor|_cents|_kobo)$/.test(key)) {
    return { path, label, kind: 'money', value };
  }
  if (typeof value === 'boolean') return { path, label, kind: 'text', value: value ? 'Yes' : 'No' };
  if (value === null || value === undefined) return { path, label, kind: 'text', value: 'None' };
  if (typeof value === 'number') return { path, label, kind: 'text', value };
  const text = String(value);
  const looksLikeCode =
    CODE_KEY.test(key) || (/\d/.test(text) && !/\s/.test(text) && text.length > 12);
  return { path, label, kind: looksLikeCode ? 'code' : 'text', value: text };
}

export function payloadRows(payload: unknown, prefix = ''): PayloadRow[] {
  if (payload === null || typeof payload !== 'object') return [];
  const rows: PayloadRow[] = [];
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value)) {
      rows.push({
        path,
        label: labelFor(key),
        kind: 'text',
        value: value.length === 0 ? 'None' : value.map((item) => String(item)).join(', '),
      });
    } else if (value !== null && typeof value === 'object') {
      rows.push(...payloadRows(value, path));
    } else {
      rows.push(rowFor(path, key, value));
    }
  }
  return rows;
}

export function PayloadFields({ payload, currency }: { payload: unknown; currency: Currency }) {
  const rows = payloadRows(payload);
  if (rows.length === 0)
    return <p className="text-small text-text-3">Nothing is sent with this action.</p>;
  return (
    <dl className="grid grid-cols-[minmax(10rem,auto)_1fr] gap-x-6 gap-y-2.5 rounded-md border border-border bg-surface-2 p-4 text-small">
      {rows.map((row) => (
        <div key={row.path} className="contents">
          <dt className="text-text-2">{row.label}</dt>
          <dd className="min-w-0 text-text">
            {row.kind === 'money' ? (
              <Money minor={row.value as number} currency={currency} />
            ) : row.kind === 'code' ? (
              <span className="font-mono text-code wrap-anywhere">{row.value}</span>
            ) : (
              <span className="wrap-anywhere">{row.value}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
