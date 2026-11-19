import type { CaseState } from '@trails/shared';

export interface SupportStatus {
  status_text: string;
  next_step: string;
  owner: string;
}

const STATUS: Record<CaseState, SupportStatus> = {
  queued: {
    status_text: "We've received the request and the check is about to start.",
    next_step: 'The records are checked automatically, usually within minutes.',
    owner: 'Automatic check',
  },
  investigating: {
    status_text: "We're checking the payment records now.",
    next_step: 'The records are checked automatically, usually within minutes.',
    owner: 'Automatic check',
  },
  awaiting_review: {
    status_text: "We've checked the records and a specialist is reviewing the result.",
    next_step: 'A disputes analyst confirms the result before anything changes.',
    owner: 'Disputes team',
  },
  escalated: {
    status_text: 'A specialist team is looking into this more closely.',
    next_step: 'The specialist team decides. Support tells the customer when it does.',
    owner: 'Specialist team',
  },
  resolved: {
    status_text: 'This case is closed.',
    next_step: 'Nothing more to do unless the customer comes back.',
    owner: 'No one',
  },
  rejected: {
    status_text: 'This case is closed.',
    next_step: 'Nothing more to do unless the customer comes back.',
    owner: 'No one',
  },
  failed: {
    status_text: "We're still checking the payment records.",
    next_step: 'A disputes analyst restarts the check.',
    owner: 'Disputes team',
  },
};

const SENSITIVE: SupportStatus = {
  status_text: 'This request is under review.',
  next_step: 'The review team decides. Support tells the customer when it does.',
  owner: 'Review team',
};

export function supportStatus(state: CaseState, sensitive: boolean): SupportStatus {
  return sensitive ? SENSITIVE : STATUS[state];
}

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'Africa/Lagos',
});

export interface ReplyInput {
  state: CaseState;
  sensitive: boolean;
  reference: string;
  caseTypeName: string;
  dueAt: number;
  now: number;
}

export function draftReply(input: ReplyInput): string {
  const subject = `your ${input.caseTypeName.toLowerCase()} (reference ${input.reference})`;
  const by = input.dueAt > input.now ? `by ${dayFormat.format(input.dueAt)}` : 'as soon as we can';
  if (input.sensitive) {
    return `Thank you for your patience. We're reviewing ${subject} and will update you ${by}.`;
  }
  switch (input.state) {
    case 'queued':
    case 'investigating':
    case 'failed':
      return `Thank you for getting in touch. We're checking ${subject} now and will update you ${by}.`;
    case 'awaiting_review':
      return `Thank you for your patience. We've checked the records for ${subject} and a specialist is confirming the result. We'll update you ${by}.`;
    case 'escalated':
      return `Thank you for your patience. ${capitalise(subject)} needs a closer look from a specialist team. We'll update you ${by}.`;
    case 'resolved':
    case 'rejected':
      return `We've finished reviewing ${subject} and closed the case. If anything still looks wrong, reply to this message and we'll take another look.`;
  }
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
