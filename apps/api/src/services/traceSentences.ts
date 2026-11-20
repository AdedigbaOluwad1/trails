import { formatMoney, joinList, toolSubject, toolTitle, type Currency } from '@trails/shared';
import type { TraceFact } from './traceFacts';

const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

function humanize(value: string) {
  if (!SNAKE.test(value)) return value;
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function factText(fact: TraceFact, currency: Currency): string {
  const { value } = fact;
  if (value === null) return 'not given';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (fact.kind === 'money_minor' && typeof value === 'number') return formatMoney(value, currency);
  if (fact.kind === 'timestamp') {
    const at = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(at)
      ? new Date(at).toISOString().slice(0, 16).replace('T', ' ')
      : String(value);
  }
  if (typeof value === 'number') return value.toLocaleString('en-GB');
  if (fact.masked || fact.kind === 'identifier') return value;
  return humanize(value).toLowerCase();
}

const VERBS: [RegExp, string][] = [
  [/^get\s+/i, 'Looked up '],
  [/^list\s+/i, 'Listed '],
  [/^find\s+/i, 'Searched for '],
  [/^check\s+/i, 'Checked '],
  [/^search\s+/i, 'Searched '],
];

export function toolAction(tool: string, description: string | undefined): string {
  const first =
    (description ?? '')
      .split(/(?<=[.:])\s|[:]/)[0]
      ?.replace(/[.:]$/, '')
      .trim() ?? '';
  for (const [pattern, verb] of VERBS) {
    if (pattern.test(first)) {
      const rest = first.replace(pattern, '');
      return `${verb}${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
    }
  }
  return toolTitle(tool);
}

function keyFacts(facts: readonly TraceFact[]): TraceFact[] {
  const documented = facts.filter(
    (f) => f.documented && f.value !== null && f.kind !== 'identifier',
  );
  const status = documented.filter((f) =>
    /status|state|result|found|finali[sz]ed/i.test(`${f.path} ${f.label}`),
  );
  const chosen = [...status, ...documented.filter((f) => !status.includes(f))];
  return chosen.slice(0, 2);
}

export interface SentenceInput {
  kind: string;
  input: unknown;
  output: unknown;
  tool: string | null;
  toolDescription?: string;
  facts: readonly TraceFact[] | null;
  toolOk: boolean | null;
  toolError: string | null;
  outcomeLabels: ReadonlyMap<string, string>;
  currency: Currency;
}

const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function stepSentence(step: SentenceInput): string {
  const input = record(step.input);
  const output = record(step.output);
  if (step.kind === 'tool_result') {
    const action = toolAction(step.tool ?? 'a tool', step.toolDescription);
    if (step.toolOk === false) {
      return `${action}, but it did not return a result (${humanize(step.toolError ?? 'error').toLowerCase()}).`;
    }
    const shown = keyFacts(step.facts ?? []);
    if (shown.length === 0) return `${action}. It returned none of its documented fields.`;
    return `${action}. ${shown.map((f) => `${f.label}: ${factText(f, step.currency)}`).join('; ')}.`;
  }
  if (step.kind === 'model') {
    const calls = Array.isArray(output.tool_calls) ? output.tool_calls.map(record) : [];
    const decision = calls.find((c) => c.name === 'submit_decision');
    if (decision) {
      const args = record(decision.arguments);
      const outcome = typeof args.outcome === 'string' ? args.outcome : '';
      const label = step.outcomeLabels.get(outcome) ?? humanize(outcome);
      const confidence =
        typeof args.confidence === 'number'
          ? ` with ${Math.round(args.confidence * 100)}% confidence`
          : '';
      return label ? `Proposed “${label}”${confidence}.` : 'Submitted a decision.';
    }
    const names = calls.map((c) => toolSubject(String(c.name ?? '')));
    if (names.length > 0) return `Decided to check ${joinList(names)}.`;
    return 'Thought about the case without asking for a lookup.';
  }
  if (step.kind === 'system') {
    if (input.event === 'decision_rejected') {
      return 'Sent the decision back to the agent because it did not pass the checks.';
    }
    if (input.event === 'fallback_decision') {
      return 'No valid decision arrived, so the case falls back to an outcome a person decides.';
    }
    const attempt = typeof input.attempt === 'number' ? `, attempt ${input.attempt}` : '';
    return `Started the investigation${attempt}.`;
  }
  return `${humanize(step.kind)}.`;
}

export function stepTitle(step: SentenceInput): string {
  if (step.kind === 'tool_result') return toolTitle(step.tool ?? '');
  if (step.kind === 'model') {
    const calls = Array.isArray(record(step.output).tool_calls)
      ? (record(step.output).tool_calls as unknown[]).map(record)
      : [];
    if (calls.some((c) => c.name === 'submit_decision')) return 'Proposed a decision';
    return calls.length > 0 ? 'Decided what to check' : 'Reviewed the case';
  }
  if (step.kind === 'system') {
    const input = record(step.input);
    if (input.event === 'decision_rejected') return 'Decision sent back';
    if (input.event === 'fallback_decision') return 'Handed to a person';
    return 'Investigation started';
  }
  return humanize(step.kind);
}
