import type { ChatRequest, ChatResponse, LLMProvider } from '../ai/provider';
import type { SeedData } from '../seed/context';
import { stepIdsFrom, toolTurn } from './fakeProvider';
import { toPackDecision } from './packDecision';

type Variation = (demoCaseId: string, answer: Record<string, unknown>) => Record<string, unknown>;

export function createExpectedAnswerProvider(data: SeedData, vary?: Variation): LLMProvider {
  const demoByTransaction = new Map(data.demoCases.map((demo) => [demo.transactionId, demo]));

  function transactionIdOf(request: ChatRequest): string {
    const user = request.messages[1];
    const text = user?.role === 'user' ? user.content : '';
    return /transaction_id: (\S+)/.exec(text)![1]!;
  }

  function answerFor(transactionId: string, stepIds: string[]) {
    const demo = demoByTransaction.get(transactionId)!;
    const base = {
      classified_type: demo.expectedClassifiedType,
      outcome: 'escalate',
      confidence: 0.85,
      risk_level: 'medium',
      fraud_suspected: false,
      recommended_action: 'manual_review',
      reasoning:
        'Based on the transaction, ledger and settlement records the evidence points to this classification.',
      evidence: [
        { tool_call_id: stepIds[0], claim: 'Transaction details were retrieved.' },
        { tool_call_id: stepIds[1], claim: 'Ledger entries were checked.' },
      ],
      customer_message:
        'Thank you for contacting us. We have reviewed your dispute and will update you shortly.',
    };
    let answer: Record<string, unknown>;
    switch (demo.expectedClassifiedType) {
      case 'failed_transfer_debit':
        answer = {
          ...base,
          outcome: 'auto_resolve',
          confidence: 0.95,
          recommended_action: 'reverse_debit',
          risk_level: 'low',
        };
        break;
      case 'duplicate_charge':
        answer = {
          ...base,
          outcome: 'auto_resolve',
          confidence: 0.95,
          recommended_action: 'refund_duplicate',
          risk_level: 'low',
        };
        break;
      case 'unauthorised_payment':
        answer = { ...base, fraud_suspected: true, risk_level: 'high' };
        break;
      case 'legitimate_transaction':
        answer = {
          ...base,
          outcome: 'reject',
          confidence: 0.9,
          recommended_action: 'none',
          risk_level: 'low',
        };
        break;
      default:
        answer = base;
    }
    return vary ? vary(demo.id, answer) : answer;
  }

  return {
    async chat(request): Promise<ChatResponse> {
      const transactionId = transactionIdOf(request);
      const stepIds = stepIdsFrom(request);
      if (stepIds.length === 0) {
        return toolTurn([
          { id: 'a', name: 'get_transaction', arguments: {} },
          { id: 'b', name: 'get_ledger_entries', arguments: {} },
          { id: 'c', name: 'get_settlement_status', arguments: {} },
        ]);
      }
      return toolTurn([
        {
          id: 'd',
          name: 'submit_decision',
          arguments: toPackDecision(answerFor(transactionId, stepIds), request),
        },
      ]);
    },
  };
}
