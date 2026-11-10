import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations } from '../test/db';

function freshDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  applyMigrations(db);
  return db;
}

function seedParents(db: Database.Database) {
  db.prepare(
    `insert into customers values ('cus_1','Ada','****1','retail',100,'low','Lagos',1)`,
  ).run();
  db.prepare(
    `insert into transactions (id, reference, customer_id, type, channel, amount_minor, currency, status, city, ip_country, created_at)
     values ('txn_1','ref1','cus_1','transfer','mobile',1000,'NGN','failed','Lagos','NG',1)`,
  ).run();
  db.prepare(
    `insert into disputes (id, transaction_id, customer_id, reason_code, amount_minor, status, sla_due_at, created_at, updated_at)
     values ('dsp_1','txn_1','cus_1','failed_transfer',1000,'queued',2,1,1)`,
  ).run();
  db.prepare(
    `insert into investigations (id, dispute_id, profile, model, started_at) values ('inv_1','dsp_1','onprem','m',1)`,
  ).run();
}

describe('schema', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
    seedParents(db);
  });

  it('applies the migrations to a fresh database', () => {
    const tables = db
      .prepare(`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`)
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'customers',
        'merchants',
        'devices',
        'transactions',
        'ledger_entries',
        'settlements',
        'disputes',
        'investigations',
        'agent_steps',
        'analyst_actions',
        'config',
        'demo_cases',
      ]),
    );
  });

  it('rejects a duplicate (investigation_id, seq) on agent_steps', () => {
    const insert = () =>
      db
        .prepare(
          `insert into agent_steps (id, investigation_id, seq, kind, input_json, output_json, prev_hash, hash, created_at)
           values (?, 'inv_1', 1, 'system', '{}', '{}', 'p', 'h', 1)`,
        )
        .run(`stp_${Math.random()}`);
    insert();
    expect(insert).toThrow(/UNIQUE/);
  });

  it('rejects a second settlement for the same transaction', () => {
    const insert = (id: string) =>
      db
        .prepare(
          `insert into settlements (id, transaction_id, status, updated_at) values (?, 'txn_1', 'failed', 1)`,
        )
        .run(id);
    insert('stl_1');
    expect(() => insert('stl_2')).toThrow(/UNIQUE/);
  });

  it('rejects a duplicate transaction reference', () => {
    expect(() =>
      db
        .prepare(
          `insert into transactions (id, reference, customer_id, type, channel, amount_minor, currency, status, city, ip_country, created_at)
           values ('txn_2','ref1','cus_1','transfer','mobile',1,'NGN','failed','Lagos','NG',1)`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('rejects a duplicate staff email or staff ID', () => {
    const insert = (id: string, staffId: string, email: string) =>
      db
        .prepare(
          `insert into staff (id, staff_id, name, email, role, status, created_at) values (?, ?, 'N', ?, 'viewer', 'active', 1)`,
        )
        .run(id, staffId, email);
    insert('usr_1', '100001', 'a@bank.example');
    expect(() => insert('usr_2', '100001', 'b@bank.example')).toThrow(/UNIQUE/);
    expect(() => insert('usr_3', '100002', 'a@bank.example')).toThrow(/UNIQUE/);
  });
});
