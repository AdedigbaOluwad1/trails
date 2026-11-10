export interface ApiErrorInit {
  details?: unknown;
  requestId?: string;
}

export class ApiError extends Error {
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(
    public status: number,
    public code: string,
    message: string,
    init: ApiErrorInit = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.details = init.details;
    this.requestId = init.requestId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
