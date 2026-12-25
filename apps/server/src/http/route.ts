import {
  ApiError,
  type Id,
  type RouteBody,
  type RouteDef,
  type RouteParams,
  type RouteQuery,
  type RouteResponse,
} from '@epigraph/shared';
import type { Context, Hono } from 'hono';
import type { z } from 'zod';

export interface User {
  id: Id;
  email: string;
  name: string;
}

export interface AppEnv {
  Variables: {
    /** Set by the auth middleware for everything except `/healthz`, `/kosync/*` and the web files. */
    user: User;
  };
}
export type App = Hono<AppEnv>;

export interface RouteContext<R extends RouteDef> {
  c: Context<AppEnv>;
  ownerId: Id;
  params: RouteParams<R>;
  query: RouteQuery<R>;
  body: RouteBody<R>;
}

/** JSON routes return the response data. The other kinds return a `Response`. */
type Result<R extends RouteDef> = R extends { kind: 'binary' | 'events' | 'redirect' }
  ? Response
  : RouteResponse<R>;

const parse = (schema: z.ZodType | undefined, value: unknown, where: string): unknown => {
  if (!schema) return undefined;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => issue.path.join('.') || where);
  throw new ApiError('bad_request', `Not valid: ${[...new Set(fields)].join(', ')}`);
};

const readJson = async (c: Context<AppEnv>): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError('bad_request', 'The body is not JSON.');
  }
};

/**
 * Registers one route of `api`. Input is validated before the handler runs. JSON output is validated after it,
 * so a hidden field that slips into a response is cut off here.
 */
export const route = <R extends RouteDef>(
  app: App,
  def: R,
  handler: (context: RouteContext<R>) => Result<R> | Promise<Result<R>>,
): void => {
  app.on(def.method, [def.path], async (c) => {
    const context = {
      c,
      ownerId: c.get('user')?.id,
      params: parse(def.params, c.req.param(), 'address'),
      query: parse(def.query, c.req.query(), 'query'),
      body: def.body ? parse(def.body, await readJson(c), 'body') : undefined,
    } as RouteContext<R>;
    const result = await handler(context);
    if (result instanceof Response) return result;
    c.header('cache-control', 'no-store');
    return c.json(def.response.parse(result) as object, def.status ?? 200);
  });
};
