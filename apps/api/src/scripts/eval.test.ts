import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvalHarness } from '../test/evalHarness';
import { evalPassed, formatReport, type EvalReportData } from './eval-report';
import { runEval } from './eval-run';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('pnpm eval with a model that always gives the expected answer', () => {
  it('reports 100% on all 40 demo cases', async () => {
    const h = await createEvalHarness();
    const lines: string[] = [];
    const outcome = await runEval({
      baseUrl: 'http://api.test',
      fetch: h.fetchViaApp,
      log: (line) => lines.push(line),
      sleep: async () => undefined,
    });

    expect(outcome.passed).toBe(true);
    const s = outcome.report.summary;
    expect(s).toMatchObject({
      total_cases: 40,
      submitted: 40,
      pending: 0,
      evaluated: 40,
      classification_accuracy: 1,
      disposition_accuracy: 1,
      evidence_validity_rate: 1,
    });
    expect(outcome.report.accuracy).toBe(1);
    expect(outcome.report.rows).toHaveLength(40);
    expect(outcome.report.rows.every((row) => row.match)).toBe(true);
    expect(s.by_scenario.map((x) => [x.scenario, x.total]).sort()).toEqual([
      ['duplicate_charge', 8],
      ['failed_transfer', 8],
      ['legitimate', 8],
      ['non_delivery', 8],
      ['unauthorised', 8],
    ]);
    expect(s.models).toEqual([{ profile: 'onprem', model: 'onprem-model', count: 40 }]);
    expect(outcome.text).toContain('100.0%');
    expect(outcome.text).not.toContain('BELOW TARGET');
    expect(outcome.text).not.toContain('Mismatches');
    expect(lines[0]).toBe('Submitted 40 demo disputes');
  });

  it('actually resolved the auto cases and left the rest for review', async () => {
    const h = await createEvalHarness();
    await runEval({
      baseUrl: 'http://api.test',
      fetch: h.fetchViaApp,
      sleep: async () => undefined,
      log: () => undefined,
    });
    const counts = Object.fromEntries(
      (
        h.sqlite.prepare('select status, count(*) as n from disputes group by status').all() as {
          status: string;
          n: number;
        }[]
      ).map((r) => [r.status, r.n]),
    );
    expect(counts).toEqual({ resolved: 12, awaiting_review: 28 });
  });

  it('on a second run reports on the existing disputes instead of creating more', async () => {
    const h = await createEvalHarness();
    const base = { baseUrl: 'http://api.test', fetch: h.fetchViaApp, sleep: async () => undefined };
    await runEval({ ...base, log: () => undefined });
    const lines: string[] = [];
    const second = await runEval({ ...base, log: (line) => lines.push(line) });
    expect(lines[0]).toContain('No unused demo cases left');
    expect(second.report.summary.submitted).toBe(40);
    expect((h.sqlite.prepare('select count(*) as n from disputes').get() as { n: number }).n).toBe(
      40,
    );
  });
});

describe('pnpm eval with a model that gets things wrong', () => {
  it('fails, lists mismatches and counts them in the scenario table', async () => {
    const h = await createEvalHarness({
      vary: (_id, answer) =>
        answer.classified_type === 'unauthorised_payment'
          ? { ...answer, classified_type: 'unknown' }
          : answer,
    });
    const outcome = await runEval({
      baseUrl: 'http://api.test',
      fetch: h.fetchViaApp,
      sleep: async () => undefined,
      log: () => undefined,
    });
    expect(outcome.passed).toBe(false);
    expect(outcome.report.summary.classification_accuracy).toBeCloseTo(32 / 40);
    expect(outcome.report.summary.disposition_accuracy).toBe(1);
    expect(outcome.report.rows.filter((r) => !r.match)).toHaveLength(8);
    expect(outcome.text).toContain('BELOW TARGET');
    expect(outcome.text).toContain('Mismatches:');
    expect(outcome.text).toContain(
      'expected unauthorised_payment / needs_review, got unknown / needs_review',
    );
    const unauthorised = outcome.report.summary.by_scenario.find(
      (x) => x.scenario === 'unauthorised',
    )!;
    expect(unauthorised.classification_accuracy).toBe(0);
  });

  it('counts a case whose evidence does not check out as a disposition miss', async () => {
    const h = await createEvalHarness({
      vary: (_id, answer) =>
        answer.outcome === 'auto_resolve'
          ? { ...answer, evidence: [{ tool_call_id: 'stp_invented', claim: 'made up' }] }
          : answer,
    });
    const outcome = await runEval({
      baseUrl: 'http://api.test',
      fetch: h.fetchViaApp,
      sleep: async () => undefined,
      log: () => undefined,
    });
    expect(outcome.report.summary.evidence_validity_rate).toBeLessThan(1);
    expect(outcome.report.summary.disposition_accuracy).toBeLessThan(1);
    expect(outcome.passed).toBe(false);
  });
});

describe('profile switching', () => {
  it('runs with the requested profile and restores the previous one', async () => {
    const h = await createEvalHarness();
    const outcome = await runEval({
      baseUrl: 'http://api.test',
      fetch: h.fetchViaApp,
      profile: 'hosted',
      sleep: async () => undefined,
      log: () => undefined,
    });
    expect(new Set(h.profilesUsed)).toEqual(new Set(['hosted']));
    expect(outcome.report.summary.models[0]).toMatchObject({
      profile: 'hosted',
      model: 'hosted-model',
    });
    expect(await h.config.get('ai.active_profile')).toBe('onprem');
  });

  it('fails clearly for an unknown profile without submitting anything', async () => {
    const h = await createEvalHarness();
    await expect(
      runEval({
        baseUrl: 'http://api.test',
        fetch: h.fetchViaApp,
        profile: 'ghost',
        sleep: async () => undefined,
        log: () => undefined,
      }),
    ).rejects.toThrow(/Unknown AI profile/);
    expect((h.sqlite.prepare('select count(*) as n from disputes').get() as { n: number }).n).toBe(
      0,
    );
  });
});

describe('waiting for results', () => {
  it('keeps polling until nothing is pending and reports progress', async () => {
    const h = await createEvalHarness();
    let polls = 0;
    const slowFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await h.fetchViaApp(input, init);
      if (String(input).endsWith('/demo/eval') && polls++ === 0) {
        const body = JSON.parse(await res.text());
        body.summary.pending = 5;
        body.summary.evaluated = 35;
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return res;
    }) as typeof fetch;
    const lines: string[] = [];
    const sleeps: number[] = [];
    await runEval({
      baseUrl: 'http://api.test',
      fetch: slowFetch,
      pollMs: 1234,
      log: (line) => lines.push(line),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(sleeps).toEqual([1234]);
    expect(lines).toContain('Progress: 35/40 finished');
  });

  it('gives up with a clear message after the timeout', async () => {
    const h = await createEvalHarness();
    const stuck = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await h.fetchViaApp(input, init);
      if (!String(input).endsWith('/demo/eval')) return res;
      const body = JSON.parse(await res.text());
      body.summary.pending = 3;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    await expect(
      runEval({
        baseUrl: 'http://api.test',
        fetch: stuck,
        timeoutMs: -1,
        sleep: async () => undefined,
        log: () => undefined,
      }),
    ).rejects.toThrow(/Timed out waiting for 3 disputes/);
  });

  it('explains what to do when the API says no to the request', async () => {
    const h = await createEvalHarness({ devUser: { email: 'v@x.y', role: 'viewer' } });
    await expect(
      runEval({
        baseUrl: 'http://api.test',
        fetch: h.fetchViaApp,
        sleep: async () => undefined,
        log: () => undefined,
      }),
    ).rejects.toThrow(/POST \/demo\/submit failed \(403\)/);
  });
});

describe('formatReport', () => {
  const report: EvalReportData = {
    rows: [
      {
        dispute_id: 'dsp_a',
        scenario: 'duplicate_charge',
        status: 'resolved',
        pending: false,
        expected_type: 'duplicate_charge',
        actual_type: 'duplicate_charge',
        expected_disposition: 'auto_resolve',
        actual_disposition: 'auto_resolve',
        match: true,
      },
      {
        dispute_id: 'dsp_b',
        scenario: 'unauthorised',
        status: 'failed',
        pending: false,
        expected_type: 'unauthorised_payment',
        actual_type: null,
        expected_disposition: 'needs_review',
        actual_disposition: null,
        match: false,
      },
    ],
    accuracy: 0.5,
    summary: {
      total_cases: 40,
      submitted: 2,
      pending: 0,
      evaluated: 2,
      classification_accuracy: 0.5,
      disposition_accuracy: 0.5,
      evidence_validity_rate: 1,
      avg_investigation_ms: 31_250,
      p95_investigation_ms: 44_000,
      by_scenario: [
        {
          scenario: 'duplicate_charge',
          total: 1,
          classification_accuracy: 1,
          disposition_accuracy: 1,
        },
        { scenario: 'unauthorised', total: 1, classification_accuracy: 0, disposition_accuracy: 0 },
      ],
      models: [{ profile: 'hosted', model: '@cf/meta/llama', count: 1 }],
    },
  };

  it('prints accuracy, timing, the scenario table and mismatches', () => {
    const text = formatReport(report);
    expect(text).toContain('2 of 40 demo cases evaluated');
    expect(text).toContain('Model: @cf/meta/llama (profile hosted, 1 cases)');
    expect(text).toMatch(/Classification accuracy\s+50\.0%\s+target 90\.0%\s+BELOW TARGET/);
    expect(text).toMatch(/Evidence validity\s+100\.0%\s+target 100\.0%\s+PASS/);
    expect(text).toContain('avg 31.3 s');
    expect(text).toContain('p95 44.0 s');
    expect(text).toMatch(/duplicate_charge\s+1\s+100\.0%\s+100\.0%/);
    expect(text).toContain(
      'dsp_b  unauthorised: expected unauthorised_payment / needs_review, got no result / no result (failed)',
    );
  });

  it('only passes when targets are met and nothing is pending', () => {
    expect(evalPassed(report)).toBe(false);
    const good = {
      ...report,
      summary: { ...report.summary, classification_accuracy: 0.9, disposition_accuracy: 0.95 },
    };
    expect(evalPassed(good)).toBe(true);
    expect(evalPassed({ ...good, summary: { ...good.summary, pending: 1 } })).toBe(false);
    expect(
      evalPassed({ ...good, summary: { ...good.summary, evidence_validity_rate: 0.99 } }),
    ).toBe(false);
    expect(evalPassed({ ...good, summary: { ...good.summary, evaluated: 0 } })).toBe(false);
  });
});
