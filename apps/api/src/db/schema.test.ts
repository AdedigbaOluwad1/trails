import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations, restoreFixtureWorkspace } from '../test/db';

function freshDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  applyMigrations(db);
  restoreFixtureWorkspace(db);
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
        'bank_ledger_entries',
        'settlements',
        'disputes',
        'investigations',
        'agent_steps',
        'analyst_actions',
        'config',
        'demo_cases',
        'workspaces',
        'api_keys',
        'connections',
        'tools',
        'tool_versions',
        'case_types',
        'case_type_versions',
        'cases',
        'ledger_entries',
        'ledger_blocks',
        'ledger_anchors',
        'actions',
        'action_events',
        'webhook_endpoints',
        'break_glass_grants',
        'platform_counters',
      ]),
    );
  });

  it('leaves no workspace behind after the migrations', () => {
    const bare = new Database(':memory:');
    applyMigrations(bare);
    expect(bare.prepare(`select id from workspaces`).all()).toEqual([]);
  });

  it('defaults legacy rows to the fixture workspace', () => {
    const ws = db.prepare(`select id, status, shadow_mode as shadow from workspaces`).all();
    expect(ws).toEqual([{ id: 'ws_demo', status: 'active', shadow: 1 }]);
    const dispute = db.prepare(`select workspace_id as w from disputes where id = 'dsp_1'`).get();
    expect(dispute).toEqual({ w: 'ws_demo' });
  });

  describe('kernel tables', () => {
    function seedCase() {
      db.prepare(
        `insert into case_types (id, workspace_id, key, name, created_at) values ('ct_1','ws_demo','failed-withdrawal','Failed withdrawal',1)`,
      ).run();
      db.prepare(
        `insert into case_type_versions (id, workspace_id, case_type_id, version, definition_json, definition_hash, published_by, created_at)
         values ('ctv_1','ws_demo','ct_1',1,'{}','h','a@x.example',1)`,
      ).run();
      db.prepare(
        `insert into cases (id, workspace_id, case_type_id, case_type_version_id, idempotency_key, intake_json, due_at, created_at, updated_at)
         values ('cas_1','ws_demo','ct_1','ctv_1','idem-1','{}',2,1,1)`,
      ).run();
    }

    function insertEntry(id: string, caseId: string | null, seq: number | null, wsSeq: number) {
      return db
        .prepare(
          `insert into ledger_entries (id, workspace_id, case_id, seq, ws_seq, kind, input_hash, output_hash, payload_hash, prev_hash, ws_prev_hash, hash, created_at)
           values (?, 'ws_demo', ?, ?, ?, 'system', 'i', 'o', 'p', 'pp', 'wp', ?, 1)`,
        )
        .run(id, caseId, seq, wsSeq, `h_${id}`);
    }

    it('rejects a second case with the same idempotency key in a workspace', () => {
      seedCase();
      const insert = (id: string, key: string | null) =>
        db
          .prepare(
            `insert into cases (id, workspace_id, case_type_id, case_type_version_id, idempotency_key, intake_json, due_at, created_at, updated_at)
             values (?, 'ws_demo', 'ct_1', 'ctv_1', ?, '{}', 2, 1, 1)`,
          )
          .run(id, key);
      expect(() => insert('cas_2', 'idem-1')).toThrow(/UNIQUE/);
      insert('cas_3', null);
      insert('cas_4', null);
    });

    it('rejects a duplicate workspace sequence on the ledger', () => {
      seedCase();
      insertEntry('lgr_1', 'cas_1', 1, 1);
      expect(() => insertEntry('lgr_2', 'cas_1', 2, 1)).toThrow(/UNIQUE/);
    });

    it('rejects a duplicate case sequence on the ledger and allows case-less entries', () => {
      seedCase();
      insertEntry('lgr_1', 'cas_1', 1, 1);
      expect(() => insertEntry('lgr_2', 'cas_1', 1, 2)).toThrow(/UNIQUE/);
      insertEntry('lgr_3', null, null, 3);
      insertEntry('lgr_4', null, null, 4);
    });

    it('rejects a second action for the same case and key', () => {
      seedCase();
      const insert = (id: string) =>
        db
          .prepare(
            `insert into actions (id, workspace_id, case_id, action_key, outcome, params_json, payload_hash, created_at)
             values (?, 'ws_demo', 'cas_1', 'reverse_withdrawal', 'reverse', '{}', 'h', 1)`,
          )
          .run(id);
      insert('axn_1');
      expect(() => insert('axn_2')).toThrow(/UNIQUE/);
    });

    it('rejects a duplicate action event sequence', () => {
      seedCase();
      db.prepare(
        `insert into actions (id, workspace_id, case_id, action_key, outcome, params_json, payload_hash, created_at)
         values ('axn_1','ws_demo','cas_1','reverse_withdrawal','reverse','{}','h',1)`,
      ).run();
      const insert = (id: string) =>
        db
          .prepare(
            `insert into action_events (id, workspace_id, action_id, seq, state, actor, payload_hash, created_at)
             values (?, 'ws_demo', 'axn_1', 1, 'proposed', 'system', 'h', 1)`,
          )
          .run(id);
      insert('aev_1');
      expect(() => insert('aev_2')).toThrow(/UNIQUE/);
    });

    it('rejects rows pointing at a workspace that does not exist', () => {
      expect(() =>
        db
          .prepare(
            `insert into api_keys (id, workspace_id, name, key_prefix, key_hash, created_by, created_at)
             values ('key_1','ws_missing','n','p','h','a',1)`,
          )
          .run(),
      ).toThrow(/FOREIGN KEY/);
    });

    it('rejects two versions with the same number for one tool', () => {
      db.prepare(
        `insert into tools (id, workspace_id, name, created_at) values ('tol_1','ws_demo','get_transaction',1)`,
      ).run();
      const insert = (id: string) =>
        db
          .prepare(
            `insert into tool_versions (id, workspace_id, tool_id, version, definition_json, definition_hash, created_by, created_at)
             values (?, 'ws_demo', 'tol_1', 1, '{}', 'h', 'a', 1)`,
          )
          .run(id);
      insert('tv_1');
      expect(() => insert('tv_2')).toThrow(/UNIQUE/);
    });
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
