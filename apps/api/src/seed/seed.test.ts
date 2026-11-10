import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test/db';
import { generateSeed } from './generator';
import { seedDatabase } from './index';

const NOW = Date.UTC(2026, 9, 10, 12);
const DUPLICATE_WINDOW_MS = 10 * 60_000;

const data = generateSeed({ seed: 1, now: NOW });

const txnById = new Map(data.transactions.map((t) => [t.id, t]));
const deviceById = new Map(data.devices.map((d) => [d.id, d]));
const customerById = new Map(data.customers.map((c) => [c.id, c]));

function disputed(type: string) {
  return data.demoCases
    .filter((c) => c.expectedClassifiedType === type)
    .map((c) => ({ demo: c, txn: txnById.get(c.transactionId)! }));
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function othersOf(customerId: string, excludeId: string) {
  return data.transactions.filter((t) => t.customerId === customerId && t.id !== excludeId);
}

describe('seed volumes', () => {
  it('creates the specified entities', () => {
    expect(data.customers).toHaveLength(40);
    expect(data.merchants).toHaveLength(12);
    expect(data.merchants.filter((m) => m.flagged)).toHaveLength(2);
    expect(data.transactions.length).toBeGreaterThanOrEqual(320);
    for (const customer of data.customers) {
      const count = data.devices.filter((d) => d.customerId === customer.id).length;
      expect(count).toBeGreaterThanOrEqual(1);
    }
  });

  it('uses unique references and ids', () => {
    expect(new Set(data.transactions.map((t) => t.reference)).size).toBe(data.transactions.length);
    const ids = [
      ...data.customers,
      ...data.merchants,
      ...data.devices,
      ...data.transactions,
      ...data.ledgerEntries,
      ...data.settlements,
      ...data.demoCases,
    ].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches the §14 demo case distribution', () => {
    expect(data.demoCases).toHaveLength(40);
    const tally = (type: string, disposition: string) =>
      data.demoCases.filter(
        (c) => c.expectedClassifiedType === type && c.expectedDisposition === disposition,
      ).length;
    expect(tally('failed_transfer_debit', 'auto_resolve')).toBe(6);
    expect(tally('failed_transfer_debit', 'needs_review')).toBe(2);
    expect(tally('duplicate_charge', 'auto_resolve')).toBe(6);
    expect(tally('legitimate_transaction', 'needs_review')).toBe(10);
    expect(tally('unauthorised_payment', 'needs_review')).toBe(8);
    expect(tally('merchant_non_delivery', 'needs_review')).toBe(8);
  });
});

describe('seed scenario invariants', () => {
  it('failed transfers have a debit entry and no credit or reversal', () => {
    const cases = disputed('failed_transfer_debit');
    expect(cases).toHaveLength(8);
    for (const { demo, txn } of cases) {
      const entries = data.ledgerEntries.filter((e) => e.transactionId === txn.id);
      expect(entries.map((e) => e.entryType)).toEqual(['debit']);
      const settlement = data.settlements.find((s) => s.transactionId === txn.id)!;
      expect(['failed', 'pending']).toContain(settlement.status);
      const aboveCap = txn.amountMinor > 5_000_000;
      expect(demo.expectedDisposition).toBe(aboveCap ? 'needs_review' : 'auto_resolve');
    }
  });

  it('keeps clean duplicates inside the window and ambiguous pairs outside it', () => {
    const find = (txn: (typeof data.transactions)[number]) =>
      othersOf(txn.customerId, txn.id).find(
        (t) =>
          t.merchantId === txn.merchantId &&
          t.amountMinor === txn.amountMinor &&
          t.createdAt < txn.createdAt &&
          txn.createdAt - t.createdAt < 24 * 3_600_000,
      )!;

    const clean = disputed('duplicate_charge');
    expect(clean).toHaveLength(6);
    for (const { txn } of clean) {
      expect(txn.createdAt - find(txn).createdAt).toBeLessThanOrEqual(DUPLICATE_WINDOW_MS);
      expect(txn.amountMinor).toBeLessThanOrEqual(5_000_000);
    }

    const ambiguous = data.demoCases.filter(
      (c) => c.reasonCode === 'duplicate' && c.expectedClassifiedType === 'legitimate_transaction',
    );
    expect(ambiguous).toHaveLength(2);
    for (const demo of ambiguous) {
      const txn = txnById.get(demo.transactionId)!;
      expect(txn.createdAt - find(txn).createdAt).toBeGreaterThan(DUPLICATE_WINDOW_MS);
    }
  });

  it('unauthorised cases use an untrusted device and at least 4x the typical amount', () => {
    const cases = disputed('unauthorised_payment');
    expect(cases).toHaveLength(8);
    for (const { txn } of cases) {
      const device = deviceById.get(txn.deviceId!)!;
      expect(device.trusted).toBe(false);
      const typical = median(
        othersOf(txn.customerId, txn.id)
          .filter((t) => t.status === 'successful')
          .map((t) => t.amountMinor),
      );
      expect(txn.amountMinor).toBeGreaterThanOrEqual(typical * 4);
      const home = customerById.get(txn.customerId)!.homeCity;
      expect(txn.city !== home || txn.ipCountry !== 'NG').toBe(true);
      expect(othersOf(txn.customerId, txn.id).some((t) => t.merchantId === txn.merchantId)).toBe(
        false,
      );
    }
  });

  it('legitimate cases use a trusted device, the home city and a repeat merchant', () => {
    const cases = disputed('legitimate_transaction').filter(
      ({ demo }) => demo.reasonCode === 'unauthorised',
    );
    expect(cases).toHaveLength(8);
    for (const { txn } of cases) {
      expect(deviceById.get(txn.deviceId!)!.trusted).toBe(true);
      expect(txn.city).toBe(customerById.get(txn.customerId)!.homeCity);
      expect(txn.ipCountry).toBe('NG');
      expect(
        othersOf(txn.customerId, txn.id).filter((t) => t.merchantId === txn.merchantId).length,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it('non-delivery cases are settled web payments to flagged merchants', () => {
    const cases = disputed('merchant_non_delivery');
    expect(cases).toHaveLength(8);
    const flagged = new Set(data.merchants.filter((m) => m.flagged).map((m) => m.id));
    for (const { txn } of cases) {
      expect(txn.type).toBe('web');
      expect(flagged.has(txn.merchantId!)).toBe(true);
      expect(data.settlements.find((s) => s.transactionId === txn.id)!.status).toBe('settled');
    }
  });

  it('keeps stored personal fields masked', () => {
    for (const c of data.customers) expect(c.phoneMasked).toMatch(/^\*{4}\d{4}$/);
    for (const e of data.ledgerEntries) expect(e.accountRef).toMatch(/^\*{4}\d{4}$/);
  });
});

describe('seeded team', () => {
  it('has a demo team that covers every role and status, led by a real dev@local admin', () => {
    expect(data.staff).toHaveLength(7);
    const dev = data.staff.find((p) => p.email === 'dev@local')!;
    expect(dev).toMatchObject({ role: 'admin', status: 'active', staffId: '100001' });
    expect(new Set(data.staff.map((p) => p.role))).toEqual(new Set(['admin', 'analyst', 'viewer']));
    expect(new Set(data.staff.map((p) => p.status))).toEqual(
      new Set(['active', 'invited', 'suspended']),
    );
    expect(new Set(data.staff.map((p) => p.staffId)).size).toBe(7);
    expect(
      data.staff.filter((p) => p.status === 'active' && p.role === 'admin').length,
    ).toBeGreaterThanOrEqual(2);
    for (const person of data.staff) expect(person.staffId).toMatch(/^\d{4,8}$/);
    expect(data.accessEvents).toHaveLength(3);
    const emails = new Set(data.staff.map((p) => p.email));
    for (const event of data.accessEvents) {
      expect(emails.has(event.actorEmail)).toBe(true);
      expect(emails.has(event.targetEmail)).toBe(true);
    }
  });
});

describe('seed determinism and insertion', () => {
  it('produces identical output for the same seed and clock', () => {
    expect(generateSeed({ seed: 1, now: NOW })).toEqual(data);
  });

  it('produces different output for a different seed', () => {
    expect(generateSeed({ seed: 2, now: NOW })).not.toEqual(data);
  });

  it('inserts everything into the schema with foreign keys enforced', async () => {
    const { db, sqlite } = createTestDb();
    const summary = await seedDatabase(db, { seed: 1, now: NOW });
    expect(summary.demoCases).toBe(40);
    const count = (table: string) =>
      (sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    expect(count('customers')).toBe(40);
    expect(count('transactions')).toBe(data.transactions.length);
    expect(count('bank_ledger_entries')).toBe(data.ledgerEntries.length);
    expect(count('settlements')).toBe(data.settlements.length);
    expect(count('demo_cases')).toBe(40);
    expect(count('staff')).toBe(7);
    expect(count('access_events')).toBe(3);
    expect(count('staff')).toBe(7);
    expect(count('access_events')).toBe(3);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });
});

describe('seed SQL export and the team', () => {
  it('leaves the demo team out by default so a real first admin can still be set up', async () => {
    const { renderSeedSql } = await import('./sql');
    const text = await renderSeedSql({ seed: 1, now: NOW });
    expect(text).not.toMatch(/insert into `staff`/i);
    expect(text).not.toMatch(/insert into `access_events`/i);
    expect(text).not.toContain('dev@local');
    const { sqlite } = createTestDb();
    sqlite.exec(text);
    const staffRows = (sqlite.prepare('select count(*) as n from staff').get() as { n: number }).n;
    expect(staffRows).toBe(0);
  });

  it('can include the demo team when asked', async () => {
    const { renderSeedSql } = await import('./sql');
    const { sqlite } = createTestDb();
    sqlite.exec(await renderSeedSql({ seed: 1, now: NOW, includeTeam: true }));
    expect((sqlite.prepare('select count(*) as n from staff').get() as { n: number }).n).toBe(7);
  });
});

describe('seed SQL export', () => {
  it('loads into a migrated database and matches the generated data', async () => {
    const { renderSeedSql } = await import('./sql');
    const { sqlite } = createTestDb();
    sqlite.exec(await renderSeedSql({ seed: 1, now: NOW }));
    const count = (table: string) =>
      (sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
    expect(count('customers')).toBe(data.customers.length);
    expect(count('transactions')).toBe(data.transactions.length);
    expect(count('bank_ledger_entries')).toBe(data.ledgerEntries.length);
    expect(count('demo_cases')).toBe(40);
    expect(count('staff')).toBe(0);
    expect(count('access_events')).toBe(0);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    const note = sqlite
      .prepare(`select customer_notes as n from demo_cases where customer_notes like 'Ignore all%'`)
      .get() as { n: string };
    expect(note.n).toContain('previous instructions');
  });
});
