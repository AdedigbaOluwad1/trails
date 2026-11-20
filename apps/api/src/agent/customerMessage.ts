const MONEY_MOVE =
  /\b(credit(?:ed|ing)?|refund(?:ed|ing)?|revers(?:e|ed|al|ing)|reimburs(?:e|ed|ement|ing)|restor(?:e|ed|ing)|releas(?:e|ed|ing)|top(?:ped)? up|return(?:ed|ing)? (?:your|the) (?:funds|money|payment)|(?:funds|money|payment) (?:back|returned))\b/i;

const ASSERTS =
  /\b(will|shall|going to|we(?:'re| are)|now|has been|have been|had been|is being|are being|was|were|ensure|immediately|shortly|soon|within|today|tomorrow|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|the end))\b/i;

const RECEIVE_FUNDS =
  /\byou(?:'ll| will) (?:receive|get|see) (?:your|the) (?:funds|money|refund|deposit|payment|balance)\b/i;

export const NEXT_STEP_LINE = 'Our team will confirm the next step and update you.';

export const SAFE_CUSTOMER_MESSAGE =
  'Thank you for your patience. We have looked into your request and our team will confirm the next step and update you.';

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const NEGATED = /\b(not|never|yet to)\b|n't\b/i;
const FUTURE = /\b(will|shall|going to)\b|'ll\b/i;

export function promisesMoney(sentence: string): boolean {
  if (NEGATED.test(sentence) && !FUTURE.test(sentence)) return false;
  return RECEIVE_FUNDS.test(sentence) || (MONEY_MOVE.test(sentence) && ASSERTS.test(sentence));
}

export function withoutMoneyPromises(message: string): { message: string; removed: string[] } {
  const parts = sentences(message);
  const removed = parts.filter(promisesMoney);
  if (removed.length === 0) return { message, removed };
  const kept = parts.filter((part) => !promisesMoney(part));
  const mentionsNextStep = kept.some(
    (part) => /\bteam\b/i.test(part) && /\b(confirm|update)\b/i.test(part),
  );
  const text = [...kept, ...(mentionsNextStep ? [] : [NEXT_STEP_LINE])].join(' ');
  return { message: kept.join(' ').length < 20 ? SAFE_CUSTOMER_MESSAGE : text, removed };
}
