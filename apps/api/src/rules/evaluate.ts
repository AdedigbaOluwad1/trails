import type { Rule, RuleExpression } from './types';
import { readPath } from '../gateway/shape';

export type FactValue = string | number | boolean | null;

export interface Facts {
  case: Record<string, unknown>;
  decision: Record<string, unknown>;
  evidence: Record<string, unknown>;
  tool: Record<string, Record<string, unknown>>;
  inquiry?: Record<string, { result: string }>;
}

export function resolveFact(facts: Facts, fact: string): unknown {
  const [namespace, ...rest] = fact.split('.');
  if (namespace === 'tool') {
    const [name, ...path] = rest;
    const output = name ? facts.tool[name] : undefined;
    if (!output || path.length === 0) return undefined;
    const joined = path.join('.');
    if (Object.prototype.hasOwnProperty.call(output, joined)) return output[joined];
    return readPath(output, joined);
  }
  if (namespace === 'inquiry') {
    const [name, field] = rest;
    return name && field === 'result' ? facts.inquiry?.[name]?.result : undefined;
  }
  if (namespace === 'case' || namespace === 'decision' || namespace === 'evidence') {
    const root = facts[namespace];
    const joined = rest.join('.');
    if (Object.prototype.hasOwnProperty.call(root, joined)) return root[joined];
    return readPath(root, joined);
  }
  return undefined;
}

interface Evaluation {
  value: boolean;
  missing: Set<string>;
}

function isScalar(value: unknown): value is string | number | boolean | null {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function compare(expression: Record<string, unknown>, facts: Facts): Evaluation {
  const fact = String(expression.fact);
  const actual = resolveFact(facts, fact);
  if (actual === undefined || !isScalar(actual)) {
    return { value: false, missing: new Set([fact]) };
  }
  const missing = new Set<string>();
  if ('eq' in expression) return { value: actual === expression.eq, missing };
  if ('neq' in expression) return { value: actual !== expression.neq, missing };
  if ('in' in expression) {
    return { value: (expression.in as unknown[]).includes(actual), missing };
  }
  if (typeof actual !== 'number') return { value: false, missing };
  if ('gt' in expression) return { value: actual > Number(expression.gt), missing };
  if ('gte' in expression) return { value: actual >= Number(expression.gte), missing };
  if ('lt' in expression) return { value: actual < Number(expression.lt), missing };
  if ('lte' in expression) return { value: actual <= Number(expression.lte), missing };
  return { value: false, missing };
}

function evaluate(expression: RuleExpression, facts: Facts): Evaluation {
  if ('all' in expression) {
    const parts = expression.all.map((e) => evaluate(e, facts));
    return {
      value: parts.every((p) => p.value),
      missing: new Set(parts.flatMap((p) => [...p.missing])),
    };
  }
  if ('any' in expression) {
    const parts = expression.any.map((e) => evaluate(e, facts));
    return {
      value: parts.some((p) => p.value),
      missing: new Set(parts.flatMap((p) => [...p.missing])),
    };
  }
  if ('not' in expression) {
    const inner = evaluate(expression.not, facts);
    return { value: !inner.value, missing: inner.missing };
  }
  return compare(expression as unknown as Record<string, unknown>, facts);
}

export function matchesExpression(expression: RuleExpression, facts: Facts): boolean {
  const result = evaluate(expression, facts);
  return result.value && result.missing.size === 0;
}

export interface RuleTrace {
  rule_id: string;
  matched: boolean;
  missing_facts: string[];
}

export interface RuleSetResult {
  disposition: 'auto_resolve' | 'needs_review';
  reason: string;
  rule_id: string | null;
  trace: RuleTrace[];
}

export function evaluateRuleSet(
  rules: readonly Rule[],
  fallback: { disposition: 'auto_resolve' | 'needs_review'; reason: string },
  facts: Facts,
): RuleSetResult {
  const trace: RuleTrace[] = [];
  for (const rule of rules) {
    const result = evaluate(rule.when, facts);
    const matched = result.value && result.missing.size === 0;
    trace.push({ rule_id: rule.id, matched, missing_facts: [...result.missing].sort() });
    if (matched) {
      return {
        disposition: rule.then.disposition,
        reason: rule.then.reason,
        rule_id: rule.id,
        trace,
      };
    }
  }
  return { ...fallback, rule_id: null, trace };
}
