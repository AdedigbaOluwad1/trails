import type { Rule, RuleExpression } from '~/api/generated/model';

export type Scalar = string | number | boolean | null;
export type Path = readonly number[];

export const FACT_PATTERN =
  /^(?:(?:case|decision|evidence)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*|tool\.[a-z][a-z0-9_]*(?:\.[A-Za-z0-9_]+(?:\[\d+\])?)+)$/;
const SNAKE = /^[a-z][a-z0-9_]{1,63}$/;

export const COMPARISONS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in'] as const;
export type Comparison = (typeof COMPARISONS)[number];
export type NodeKind = Comparison | 'all' | 'any' | 'not';

export const COMPARISON_LABELS: Record<Comparison, string> = {
  eq: 'is',
  neq: 'is not',
  gt: 'is greater than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  in: 'is one of',
};

const NUMERIC = new Set<NodeKind>(['gt', 'gte', 'lt', 'lte']);

export function kindOf(expr: RuleExpression): NodeKind {
  if ('all' in expr) return 'all';
  if ('any' in expr) return 'any';
  if ('not' in expr) return 'not';
  for (const op of COMPARISONS) if (op in expr) return op;
  return 'eq';
}

export function childrenOf(expr: RuleExpression): RuleExpression[] {
  if ('all' in expr) return expr.all;
  if ('any' in expr) return expr.any;
  if ('not' in expr) return [expr.not];
  return [];
}

export function newLeaf(fact = 'decision.confidence'): RuleExpression {
  return { fact, gte: 0.8 };
}

export function newGroup(kind: 'all' | 'any'): RuleExpression {
  return kind === 'all' ? { all: [newLeaf()] } : { any: [newLeaf()] };
}

export function valueOf(expr: RuleExpression): Scalar | Scalar[] {
  if ('in' in expr) return expr.in;
  for (const op of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'] as const) {
    if (op in expr) return (expr as unknown as Record<string, Scalar>)[op] ?? null;
  }
  return null;
}

export function factOf(expr: RuleExpression): string {
  return 'fact' in expr ? expr.fact : '';
}

export function parseScalar(raw: string): Scalar {
  const text = raw.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null') return null;
  if (text !== '' && !Number.isNaN(Number(text))) return Number(text);
  return text;
}

export function formatScalar(value: Scalar | Scalar[]): string {
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  return value === null ? 'null' : String(value);
}

export function makeComparison(fact: string, op: Comparison, raw: string): RuleExpression {
  if (op === 'in') {
    const list = raw
      .split(',')
      .map((part) => parseScalar(part))
      .filter((v) => v !== '');
    return { fact, in: list };
  }
  if (NUMERIC.has(op)) {
    const n = Number(raw);
    return { fact, [op]: raw.trim() === '' ? Number.NaN : n } as RuleExpression;
  }
  return { fact, [op]: parseScalar(raw) } as RuleExpression;
}

export function getAt(expr: RuleExpression, path: Path): RuleExpression | undefined {
  let node: RuleExpression | undefined = expr;
  for (const index of path) {
    node = node ? childrenOf(node)[index] : undefined;
  }
  return node;
}

function withChildren(expr: RuleExpression, children: RuleExpression[]): RuleExpression {
  if ('all' in expr) return { all: children };
  if ('any' in expr) return { any: children };
  if ('not' in expr) return { not: children[0] ?? expr.not };
  return expr;
}

export function replaceAt(
  expr: RuleExpression,
  path: Path,
  next: (node: RuleExpression) => RuleExpression,
): RuleExpression {
  if (path.length === 0) return next(expr);
  const [head, ...rest] = path;
  const children = childrenOf(expr);
  if (head === undefined || head >= children.length) return expr;
  return withChildren(
    expr,
    children.map((child, i) => (i === head ? replaceAt(child, rest, next) : child)),
  );
}

export function addChild(expr: RuleExpression, path: Path, child: RuleExpression): RuleExpression {
  return replaceAt(expr, path, (node) => {
    if ('all' in node) return { all: [...node.all, child] };
    if ('any' in node) return { any: [...node.any, child] };
    return node;
  });
}

export function removeAt(expr: RuleExpression, path: Path): RuleExpression {
  if (path.length === 0) return expr;
  const parentPath = path.slice(0, -1);
  const index = path[path.length - 1];
  return replaceAt(expr, parentPath, (node) => {
    if ('all' in node) {
      return node.all.length > 1 ? { all: node.all.filter((_, i) => i !== index) } : node;
    }
    if ('any' in node) {
      return node.any.length > 1 ? { any: node.any.filter((_, i) => i !== index) } : node;
    }
    return node;
  });
}

export function wrapInNot(expr: RuleExpression, path: Path): RuleExpression {
  return replaceAt(expr, path, (node) => ({ not: node }));
}

export function unwrapNot(expr: RuleExpression, path: Path): RuleExpression {
  return replaceAt(expr, path, (node) => ('not' in node ? node.not : node));
}

export function switchGroup(expr: RuleExpression, path: Path): RuleExpression {
  return replaceAt(expr, path, (node) => {
    if ('all' in node) return { any: node.all };
    if ('any' in node) return { all: node.any };
    return node;
  });
}

export interface ExpressionIssue {
  path: Path;
  message: string;
}

export function validateExpression(expr: RuleExpression, path: Path = []): ExpressionIssue[] {
  const kind = kindOf(expr);
  if (kind === 'all' || kind === 'any') {
    const children = childrenOf(expr);
    const issues: ExpressionIssue[] = [];
    if (children.length < 1 || children.length > 20) {
      issues.push({ path, message: 'A group holds 1 to 20 conditions.' });
    }
    children.forEach((child, i) => issues.push(...validateExpression(child, [...path, i])));
    return issues;
  }
  if (kind === 'not')
    return validateExpression((expr as { not: RuleExpression }).not, [...path, 0]);

  const issues: ExpressionIssue[] = [];
  const fact = factOf(expr);
  if (!FACT_PATTERN.test(fact)) {
    issues.push({ path, message: 'Pick a fact such as case.amount_minor or decision.confidence.' });
  }
  const value = valueOf(expr);
  if (NUMERIC.has(kind) && (typeof value !== 'number' || Number.isNaN(value))) {
    issues.push({ path, message: 'Enter a number.' });
  }
  if (kind === 'in' && (!Array.isArray(value) || value.length < 1 || value.length > 50)) {
    issues.push({ path, message: 'List 1 to 50 values.' });
  }
  return issues;
}

export function describe(expr: RuleExpression): string {
  const kind = kindOf(expr);
  if (kind === 'all') return childrenOf(expr).map(describe).join(' and ');
  if (kind === 'any') return `(${childrenOf(expr).map(describe).join(' or ')})`;
  if (kind === 'not') return `not (${describe((expr as { not: RuleExpression }).not)})`;
  return `${factOf(expr)} ${COMPARISON_LABELS[kind as Comparison]} ${formatScalar(valueOf(expr))}`;
}

export function validateRules(rules: readonly Rule[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const seen = new Set<string>();
  if (rules.length > 50) errors.rules = 'At most 50 rules.';
  rules.forEach((rule, index) => {
    if (!SNAKE.test(rule.id))
      errors[`rules.${index}.id`] = 'Use lowercase letters, digits and underscores.';
    else if (seen.has(rule.id)) errors[`rules.${index}.id`] = 'Rule ids must be unique.';
    seen.add(rule.id);
    if (!SNAKE.test(rule.then.reason)) {
      errors[`rules.${index}.reason`] = 'Use lowercase letters, digits and underscores.';
    }
    const issue = validateExpression(rule.when)[0];
    if (issue) errors[`rules.${index}.when`] = issue.message;
  });
  return errors;
}
