export const INVESTIGATION_QUEUE = 'dispute-investigations';
export const INVESTIGATION_DLQ = 'dispute-investigations-dlq';

export interface InvestigationMessage {
  workspaceId: string;
  disputeId?: string;
  caseId?: string;
}
