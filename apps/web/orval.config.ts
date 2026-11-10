import { defineConfig } from 'orval';

export default defineConfig({
  trails: {
    input: { target: '../api/openapi.json' },
    output: {
      mode: 'tags-split',
      client: 'react-query',
      httpClient: 'fetch',
      target: 'app/api/generated',
      schemas: 'app/api/generated/model',
      clean: true,
      override: {
        mutator: { path: 'app/api/fetcher.ts', name: 'apiFetch' },
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
