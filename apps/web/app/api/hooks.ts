import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DisputeStatus, ResolutionAction, StaffRole } from '@trails/shared';
import { toConfigUpdate, toPolicyConfig } from './config-map';
import {
  getApiV1AuditAccess,
  getApiV1AuditActions,
  getApiV1AuditIntegrity,
  getApiV1AuditInvestigations,
} from './generated/audit/audit';
import {
  getApiV1Config,
  getApiV1ConfigAiProfiles,
  postApiV1ConfigAiProfilesNameTest,
  putApiV1Config,
} from './generated/config/config';
import { getApiV1DemoEval, postApiV1DemoSubmit } from './generated/demo/demo';
import {
  getApiV1Disputes,
  getApiV1DisputesId,
  getApiV1DisputesIdTrace,
  getApiV1DisputesIdVerify,
} from './generated/disputes/disputes';
import {
  patchApiV1DisputesIdMessage,
  postApiV1DisputesIdApprove,
  postApiV1DisputesIdEscalate,
  postApiV1DisputesIdOverride,
  postApiV1DisputesIdRetry,
} from './generated/actions/actions';
import { getApiV1Insights, getApiV1Overview } from './generated/insights/insights';
import { getApiV1Metrics } from './generated/metrics/metrics';
import { getApiV1Me } from './generated/system/system';
import { getSession } from './generated/session/session';
import { getApiV1Team, patchApiV1TeamId, postApiV1Team } from './generated/team/team';
import type { InviteStaff } from './generated/model';
import type { DisputeDetail, DisputeQuery, PolicyConfig, TraceResponse } from './types';

const ACTIVE = new Set<string>(['queued', 'investigating']);

export const keys = {
  me: ['me'] as const,
  session: ['session'] as const,
  team: ['team'] as const,
  access: (page: number, pageSize: number) => ['audit', 'access', page, pageSize] as const,
  profiles: ['profiles'] as const,
  config: ['config'] as const,
  metrics: ['metrics'] as const,
  overview: ['overview'] as const,
  insights: (days: number) => ['insights', days] as const,
  integrity: ['integrity'] as const,
  disputes: (query: DisputeQuery) => ['disputes', query] as const,
  dispute: (id: string) => ['dispute', id] as const,
  trace: (id: string) => ['trace', id] as const,
  verify: (id: string) => ['verify', id] as const,
  investigations: (page: number, pageSize: number) =>
    ['audit', 'investigations', page, pageSize] as const,
  actions: (page: number, pageSize: number) => ['audit', 'actions', page, pageSize] as const,
  eval: ['eval'] as const,
};

export function useProfiles() {
  return useQuery({ queryKey: keys.profiles, queryFn: () => getApiV1ConfigAiProfiles() });
}

export function useConfig() {
  return useQuery({
    queryKey: keys.config,
    queryFn: async () => toPolicyConfig(await getApiV1Config()),
  });
}

export function useMetrics() {
  return useQuery({
    queryKey: keys.metrics,
    queryFn: () => getApiV1Metrics(),
    refetchInterval: 8_000,
  });
}

export function useOverview() {
  return useQuery({
    queryKey: keys.overview,
    queryFn: () => getApiV1Overview(),
    refetchInterval: 8_000,
  });
}

export function useInsights(days: 7 | 30 | 90) {
  return useQuery({
    queryKey: keys.insights(days),
    queryFn: () => getApiV1Insights({ days }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function useIntegrity(enabled: boolean) {
  return useQuery({
    queryKey: keys.integrity,
    queryFn: () => getApiV1AuditIntegrity(),
    enabled,
    staleTime: 60_000,
  });
}

export function useDisputes(query: DisputeQuery) {
  return useQuery({
    queryKey: keys.disputes(query),
    queryFn: () => getApiV1Disputes(query),
    placeholderData: keepPreviousData,
    refetchInterval: (state) =>
      state.state.data?.items.some((item) => ACTIVE.has(item.status)) ? 3_000 : false,
  });
}

export function useDisputeSearch(q: string) {
  return useQuery({
    queryKey: ['disputes', 'search', q],
    queryFn: () => getApiV1Disputes({ q: q.trim(), pageSize: 6, sort: 'priority', order: 'asc' }),
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 2_000,
  });
}

export function useDispute(id: string) {
  return useQuery({
    queryKey: keys.dispute(id),
    queryFn: () => getApiV1DisputesId(id),
    refetchInterval: (state) => {
      const status = state.state.data?.dispute.status;
      return status && ACTIVE.has(status) ? 1_500 : false;
    },
  });
}

export function useTrace(id: string) {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.trace(id),
    queryFn: async (): Promise<TraceResponse> => {
      const previous = client.getQueryData<TraceResponse>(keys.trace(id));
      const after = previous?.steps.at(-1)?.seq ?? 0;
      const next = await getApiV1DisputesIdTrace(id, { after_seq: after });
      return { ...next, steps: [...(previous?.steps ?? []), ...next.steps] };
    },
    staleTime: 0,
    refetchInterval: (state) => (state.state.data?.done ? false : 1_500),
  });
}

export function useVerify(id: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.verify(id),
    queryFn: () => getApiV1DisputesIdVerify(id),
    enabled,
    staleTime: 30_000,
  });
}

function useAfterAction(id: string) {
  const client = useQueryClient();
  return (detail?: DisputeDetail) => {
    if (detail) client.setQueryData(keys.dispute(id), detail);
    void client.invalidateQueries({ queryKey: ['disputes'] });
    void client.invalidateQueries({ queryKey: keys.metrics });
    void client.invalidateQueries({ queryKey: keys.dispute(id) });
    void client.invalidateQueries({ queryKey: ['audit'] });
  };
}

function useOptimisticStatus(id: string) {
  const client = useQueryClient();
  return {
    onMutate: async (status: DisputeStatus) => {
      await client.cancelQueries({ queryKey: keys.dispute(id) });
      const previous = client.getQueryData<DisputeDetail>(keys.dispute(id));
      client.setQueryData<DisputeDetail>(keys.dispute(id), (detail) =>
        detail ? { ...detail, dispute: { ...detail.dispute, status } } : detail,
      );
      return { previous };
    },
    rollback: (previous?: DisputeDetail) => {
      if (previous) client.setQueryData(keys.dispute(id), previous);
    },
  };
}

export function useApprove(id: string, resolvesTo: DisputeStatus = 'resolved') {
  const after = useAfterAction(id);
  const optimistic = useOptimisticStatus(id);
  return useMutation({
    mutationFn: (message?: string) => postApiV1DisputesIdApprove(id, { message }),
    onMutate: () => optimistic.onMutate(resolvesTo),
    onError: (_error, _vars, context) => optimistic.rollback(context?.previous),
    onSuccess: after,
  });
}

export function useOverride(id: string) {
  const after = useAfterAction(id);
  const optimistic = useOptimisticStatus(id);
  return useMutation({
    mutationFn: (body: { action: ResolutionAction; reason: string; message?: string }) =>
      postApiV1DisputesIdOverride(id, body),
    onMutate: (body) => optimistic.onMutate(body.action === 'none' ? 'rejected' : 'resolved'),
    onError: (_error, _vars, context) => optimistic.rollback(context?.previous),
    onSuccess: after,
  });
}

export function useEscalate(id: string) {
  const after = useAfterAction(id);
  const optimistic = useOptimisticStatus(id);
  return useMutation({
    mutationFn: (reason: string) => postApiV1DisputesIdEscalate(id, { reason }),
    onMutate: () => optimistic.onMutate('escalated'),
    onError: (_error, _vars, context) => optimistic.rollback(context?.previous),
    onSuccess: after,
  });
}

export function useEditMessage(id: string) {
  const after = useAfterAction(id);
  return useMutation({
    mutationFn: (message: string) => patchApiV1DisputesIdMessage(id, { message }),
    onSuccess: after,
  });
}

export function useRetry(id: string) {
  const client = useQueryClient();
  const after = useAfterAction(id);
  return useMutation({
    mutationFn: () => postApiV1DisputesIdRetry(id),
    onSuccess: (detail) => {
      client.removeQueries({ queryKey: keys.trace(id) });
      after(detail);
    },
  });
}

export function useSetProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      await putApiV1Config({ 'ai.active_profile': name });
      return getApiV1ConfigAiProfiles();
    },
    onSuccess: (profiles) => {
      client.setQueryData(keys.profiles, profiles);
      void client.invalidateQueries({ queryKey: keys.config });
    },
  });
}

export function useTestProfile() {
  return useMutation({ mutationFn: (name: string) => postApiV1ConfigAiProfilesNameTest(name) });
}

export function useSaveConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (update: Partial<PolicyConfig>) =>
      toPolicyConfig(await putApiV1Config(toConfigUpdate(update))),
    onSuccess: (config) => {
      client.setQueryData(keys.config, config);
      void client.invalidateQueries({ queryKey: ['disputes'] });
    },
  });
}

export function useInvestigations(page = 1, pageSize = 25) {
  return useQuery({
    queryKey: keys.investigations(page, pageSize),
    queryFn: () => getApiV1AuditInvestigations({ page, pageSize }),
    placeholderData: keepPreviousData,
  });
}

export function useAnalystActions(page = 1, pageSize = 25) {
  return useQuery({
    queryKey: keys.actions(page, pageSize),
    queryFn: () => getApiV1AuditActions({ page, pageSize }),
    placeholderData: keepPreviousData,
  });
}

export function useDemoSubmit() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { count?: number; all?: boolean }) => postApiV1DemoSubmit(body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['disputes'] });
      void client.invalidateQueries({ queryKey: keys.metrics });
      void client.invalidateQueries({ queryKey: keys.eval });
    },
  });
}

export function useDemoEval(enabled: boolean) {
  return useQuery({ queryKey: keys.eval, queryFn: () => getApiV1DemoEval(), enabled });
}

export function useSession() {
  return useQuery({
    queryKey: keys.session,
    queryFn: () => getSession(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => getApiV1Me(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useTeam(enabled = true) {
  return useQuery({ queryKey: keys.team, queryFn: () => getApiV1Team(), enabled });
}

function useAfterTeamChange() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: keys.team });
    void client.invalidateQueries({ queryKey: ['audit'] });
    void client.invalidateQueries({ queryKey: keys.me });
  };
}

export function useInviteStaff() {
  const after = useAfterTeamChange();
  return useMutation({
    mutationFn: (body: InviteStaff) => postApiV1Team(body),
    onSuccess: after,
  });
}

export function useChangeRole() {
  const after = useAfterTeamChange();
  return useMutation({
    mutationFn: (vars: { id: string; role: StaffRole }) =>
      patchApiV1TeamId(vars.id, { role: vars.role }),
    onSuccess: after,
  });
}

export function useChangeStatus() {
  const after = useAfterTeamChange();
  return useMutation({
    mutationFn: (vars: { id: string; status: 'suspended' | 'active' }) =>
      patchApiV1TeamId(vars.id, { status: vars.status }),
    onSuccess: after,
  });
}

export function useAccessEvents(page = 1, pageSize = 25, enabled = true) {
  return useQuery({
    queryKey: keys.access(page, pageSize),
    queryFn: () => getApiV1AuditAccess({ page, pageSize }),
    placeholderData: keepPreviousData,
    enabled,
  });
}
