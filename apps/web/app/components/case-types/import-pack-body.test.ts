import { describe, expect, it } from 'vitest';
import type { PackSummary } from '~/api/generated/model';
import { importPackBody, probeValue } from './import-pack-body';

const pack: PackSummary = {
  key: 'failed-withdrawal',
  name: 'Failed withdrawal',
  description: 'A withdrawal that failed.',
  tool_count: 8,
  connection_key: 'demo-bank',
  imported: false,
  probe_fields: [
    { name: 'transaction_id', type: 'string' },
    { name: 'window_minutes', type: 'integer' },
  ],
};

describe('import pack body', () => {
  it('carries the connection map and the typed check values', () => {
    expect(
      importPackBody(pack, 'core-banking', { transaction_id: 'txn_1', window_minutes: '30' }),
    ).toEqual({
      connection_map: { 'demo-bank': 'core-banking' },
      probe_sample: { transaction_id: 'txn_1', window_minutes: 30 },
    });
  });

  it('leaves the check values out when any of them is blank or invalid', () => {
    expect(importPackBody(pack, 'core-banking', { transaction_id: 'txn_1' })).toEqual({
      connection_map: { 'demo-bank': 'core-banking' },
    });
    expect(
      importPackBody(pack, 'core-banking', { transaction_id: 'txn_1', window_minutes: 'soon' }),
    ).toEqual({ connection_map: { 'demo-bank': 'core-banking' } });
  });

  it('parses each value by its type', () => {
    expect(probeValue({ name: 'a', type: 'boolean' }, 'true')).toBe(true);
    expect(probeValue({ name: 'a', type: 'boolean' }, 'yes')).toBeNull();
    expect(probeValue({ name: 'a', type: 'number' }, '1.5')).toBe(1.5);
    expect(probeValue({ name: 'a', type: 'integer' }, '1.5')).toBeNull();
    expect(probeValue({ name: 'a', type: 'string' }, '  x ')).toBe('x');
  });
});
