import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '~/api/errors';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
        refetchOnWindowFocus: false,
        refetchIntervalInBackground: false,
      },
    },
  });
}

export const queryClient = createQueryClient();
