import {
  ApiError,
  buildUrl,
  ErrorBody,
  type RouteDef,
  type RouteInput,
  type RouteResponse,
} from '@epigraph/shared';

type Args<R extends RouteDef> = keyof RouteInput<R> extends never
  ? [input?: { signal?: AbortSignal }]
  : [input: RouteInput<R> & { signal?: AbortSignal }];

/**
 * Calls one JSON route and checks the answer. Throws `ApiError`: `offline` without a connection and
 * `login_required` when Cloudflare Access wants a new login.
 */
export const request = async <R extends RouteDef>(def: R, ...[input]: Args<R>): Promise<RouteResponse<R>> => {
  const parts = (input ?? {}) as {
    params?: Record<string, unknown>;
    query?: Record<string, unknown>;
    body?: unknown;
    signal?: AbortSignal;
  };
  let response: Response;
  try {
    response = await fetch(buildUrl(def, parts), {
      method: def.method,
      // Access answers a request with this header with 401 instead of a login page.
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...(parts.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: parts.body === undefined ? undefined : JSON.stringify(parts.body),
      redirect: 'manual',
      signal: parts.signal,
    });
  } catch (error) {
    if (parts.signal?.aborted) throw error;
    throw new ApiError('offline');
  }
  if (response.type === 'opaqueredirect' || response.status === 401) throw new ApiError('login_required');
  const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  if (!isJson) throw new ApiError(response.ok ? 'login_required' : 'internal');
  const body: unknown = await response.json();
  if (!response.ok) {
    const parsed = ErrorBody.safeParse(body);
    if (!parsed.success) throw new ApiError('internal');
    const { code, message, ...details } = parsed.data.error;
    throw new ApiError(code, message, details);
  }
  return def.response.parse(body) as RouteResponse<R>;
};
