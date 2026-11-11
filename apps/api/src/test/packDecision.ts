import type { ChatRequest } from '../ai/provider';

type Answer = Record<string, unknown>;

export function packOutcomeKey(answer: Answer): string {
  const action = answer.recommended_action;
  const type = answer.classified_type;
  if (action === 'reverse_debit') return 'reverse_debit';
  if (action === 'refund_duplicate') return 'refund_duplicate';
  if (type === 'unauthorised_payment') return 'escalate_unauthorised';
  if (type === 'merchant_non_delivery') return 'escalate_non_delivery';
  if (type === 'legitimate_transaction' || answer.outcome === 'reject') return 'reject_legitimate';
  return 'manual_review';
}

export function stepPaths(request: ChatRequest): Map<string, string> {
  const paths = new Map<string, string>();
  for (const message of request.messages) {
    if (message.role !== 'tool') continue;
    try {
      const outer = JSON.parse(message.content) as { step_id?: string; result?: string };
      if (!outer.step_id) continue;
      const inner = JSON.parse((outer.result ?? '').replace(/<\/?untrusted>/g, '')) as {
        data?: Record<string, unknown> | null;
      };
      paths.set(outer.step_id, Object.keys(inner.data ?? {})[0] ?? 'status');
    } catch {
      paths.set(String(message.tool_call_id), 'status');
    }
  }
  return paths;
}

export function toPackDecision(answer: Answer, request: ChatRequest): Answer {
  const paths = stepPaths(request);
  const evidence = (answer.evidence as { tool_call_id?: string; claim: string }[] | undefined)?.map(
    (entry) => ({
      ...entry,
      tool_call_id: entry.tool_call_id,
      path: paths.get(String(entry.tool_call_id)) ?? 'status',
    }),
  );
  const { classified_type: _t, recommended_action: _a, outcome: _o, ...rest } = answer;
  void _t;
  void _a;
  void _o;
  return { ...rest, outcome: packOutcomeKey(answer), ...(evidence ? { evidence } : {}) };
}
