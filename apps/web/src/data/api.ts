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

/** How long a request may take. A hanging one would stop every later sync. */
const TIMEOUT_MS = 30_000;

/** Turns an answer into data or an `ApiError`. `text` is the body as it arrived. */
export const readAnswer = <R extends RouteDef>(
  def: R,
  answer: { status: number; contentType: string | null; text: string },
): RouteResponse<R> => {
  const { status } = answer;
  const ok = status >= 200 && status < 300;
  // Status 0 is a redirect that was not followed: Access wants a new login.
  if (status === 0 || status === 401) throw new ApiError('login_required');
  if (!answer.contentType?.includes('application/json')) {
    // Cloudflare answers with a page of its own while the server is down.
    if (status >= 502) throw new ApiError('server_down');
    throw new ApiError(ok ? 'login_required' : 'internal');
  }
  const body: unknown = JSON.parse(answer.text);
  if (!ok) {
    const parsed = ErrorBody.safeParse(body);
    if (!parsed.success) throw new ApiError('internal');
    const { code, message, ...details } = parsed.data.error;
    throw new ApiError(code, message, details);
  }
  return def.response.parse(body) as RouteResponse<R>;
};

export type Request = <R extends RouteDef>(def: R, ...input: Args<R>) => Promise<RouteResponse<R>>;

/** `send` is `fetch`, or the server app itself in tests. */
export const createRequest =
  (send: (url: string, init: RequestInit) => Promise<Response>): Request =>
  async (def, ...[input]) => {
    const parts = (input ?? {}) as {
      params?: Record<string, unknown>;
      query?: Record<string, unknown>;
      body?: unknown;
      signal?: AbortSignal;
    };
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await send(buildUrl(def, parts), {
        method: def.method,
        // Access answers a request with this header with 401 instead of a login page.
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          ...(parts.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: parts.body === undefined ? undefined : JSON.stringify(parts.body),
        redirect: 'manual',
        signal: parts.signal ? AbortSignal.any([parts.signal, timeout]) : timeout,
      });
      text = await response.text();
    } catch (error) {
      if (parts.signal?.aborted) throw error;
      throw new ApiError('offline');
    }
    return readAnswer(def, {
      status: response.status,
      contentType: response.headers.get('content-type'),
      text,
    });
  };

/**
 * Calls one JSON route and checks the answer. Throws `ApiError`: `offline` without a connection and
 * `login_required` when Cloudflare Access wants a new login.
 */
export const request: Request = createRequest((url, init) => fetch(url, init));
