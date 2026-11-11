import { useGetCaseType, useListCaseTypes } from '~/api/generated/case-types/case-types';

export function useCaseTypeOptions() {
  const list = useListCaseTypes();
  const items = (list.data?.items ?? []).filter((item) => item.current_version_id !== null);
  return { items, isLoading: list.isLoading, isError: list.isError };
}

export function useIntakeFields(caseTypeId: string | undefined) {
  const detail = useGetCaseType(caseTypeId ?? '', { query: { enabled: Boolean(caseTypeId) } });
  return {
    fields: detail.data?.current?.definition.intake.fields ?? [],
    isLoading: detail.isLoading,
  };
}
