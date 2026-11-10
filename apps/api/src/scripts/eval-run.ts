import { evalPassed, formatReport, type EvalReportData } from './eval-report';

export interface EvalOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  profile?: string;
  pollMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export interface EvalOutcome {
  report: EvalReportData;
  passed: boolean;
  text: string;
}

export async function runEval(options: EvalOptions): Promise<EvalOutcome> {
  const doFetch = options.fetch ?? fetch;
  const log = options.log ?? ((line: string) => console.log(line));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = options.pollMs ?? 5000;
  const timeoutMs = options.timeoutMs ?? 60 * 60_000;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await doFetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...options.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = text.slice(0, 200);
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string; details?: unknown } };
        message = parsed.error?.message ?? message;
        if (parsed.error?.details) message += ` ${JSON.stringify(parsed.error.details)}`;
      } catch {
        message = text.slice(0, 200);
      }
      throw new Error(`${method} ${path} failed (${res.status}): ${message}`);
    }
    return JSON.parse(text) as T;
  }

  let previousProfile: string | undefined;
  if (options.profile) {
    const current = await api<Record<string, unknown>>('GET', '/config');
    previousProfile = String(current['ai.active_profile']);
    await api('PUT', '/config', { 'ai.active_profile': options.profile });
    log(`Using AI profile "${options.profile}" (was "${previousProfile}")`);
  }

  try {
    const submitted = await api<{ created: number; remaining: number }>('POST', '/demo/submit', {
      all: true,
    });
    log(
      submitted.created > 0
        ? `Submitted ${submitted.created} demo disputes`
        : 'No unused demo cases left; reporting on the ones already submitted',
    );

    const deadline = Date.now() + timeoutMs;
    let lastProgress = -1;
    let report = await api<EvalReportData>('GET', '/demo/eval');
    while (report.summary.pending > 0) {
      if (Date.now() > deadline) {
        throw new Error(
          `Timed out waiting for ${report.summary.pending} disputes to finish. Run pnpm eval again later.`,
        );
      }
      if (report.summary.evaluated !== lastProgress) {
        lastProgress = report.summary.evaluated;
        log(`Progress: ${report.summary.evaluated}/${report.summary.submitted} finished`);
      }
      await sleep(pollMs);
      report = await api<EvalReportData>('GET', '/demo/eval');
    }

    if (report.summary.submitted === 0) {
      throw new Error(
        'There are no submitted demo cases. Run pnpm db:reset:local to seed a fresh database.',
      );
    }
    return { report, passed: evalPassed(report), text: formatReport(report) };
  } finally {
    if (options.profile && previousProfile) {
      await api('PUT', '/config', { 'ai.active_profile': previousProfile }).catch(() => undefined);
    }
  }
}
