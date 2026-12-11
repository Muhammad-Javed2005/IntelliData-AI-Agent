import type { ApiErrorPayload } from '../types/api';

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly field?: string;
  public readonly correlationId: string;
  public readonly retryable: boolean;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = payload.code;
    this.field = payload.field;
    this.correlationId = payload.correlation_id;
    this.retryable = payload.retryable;
  }
}

let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

async function attemptTokenRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'IntelliData-AI' },
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const data = (await res.json()) as { access_token: string };
      inMemoryAccessToken = data.access_token;
      return data.access_token;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {}
): Promise<T> {
  const { skipAuthRefresh, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  if (!headers.has('Content-Type') && !(rest.body instanceof FormData) && !(rest.body instanceof Blob) && !(rest.body instanceof ArrayBuffer)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'IntelliData-AI');

  if (inMemoryAccessToken) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  let res = await fetch(path, {
    ...rest,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !skipAuthRefresh && !path.startsWith('/v1/auth/')) {
    const newToken = await attemptTokenRefresh();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(path, {
        ...rest,
        headers,
        credentials: 'include',
      });
    }
  }

  if (!res.ok) {
    let payload: ApiErrorPayload = {
      code: 'internal.error',
      message: `Request failed with status ${res.status}`,
      correlation_id: res.headers.get('X-Correlation-Id') || 'unknown',
      retryable: res.status >= 500,
    };
    try {
      const json = (await res.json()) as { error?: ApiErrorPayload };
      if (json.error) {
        payload = json.error;
      }
    } catch {
      // Non-JSON error body
    }
    throw new ApiClientError(res.status, payload);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export { attemptTokenRefresh };
