import type { ClassifiedType, DisputeStatus, ExecutionMode } from '@trails/shared';
import type { DisputeDetail, GetApiV1DisputesParams } from './generated/model';

export type {
  AccessEvent,
  AiProfile,
  AnalystAction as AnalystActionRow,
  AnalystActionAuditRow,
  ChainVerification as VerifyResponse,
  CustomerSummary,
  DemoSubmitResult,
  DisputeDetail,
  DisputeListItem,
  DisputeSummary,
  EvalResponse,
  EvalRow,
  EvidenceItem,
  InvestigationAuditRow,
  Me as MeResponse,
  Metrics,
  StaffMember,
  TraceResponse,
  TraceStep as TraceStepRow,
  TransactionSummary,
} from './generated/model';

export type InvestigationSummary = NonNullable<DisputeDetail['investigation']>;

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type DisputeQuery = Omit<GetApiV1DisputesParams, 'status' | 'type'> & {
  status?: DisputeStatus[];
  type?: ClassifiedType[];
};

export interface PolicyConfig {
  confidence_threshold: number;
  value_cap_minor: number;
  execution_mode: ExecutionMode;
  max_steps: number;
}
