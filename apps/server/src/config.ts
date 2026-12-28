import { resolve } from 'node:path';
import { DRAWINGS_WAIT_FROM } from '@epigraph/shared';
import { z } from 'zod';

const empty = (value: unknown) => (value === '' ? undefined : value);
const optional = z.preprocess(empty, z.string().optional());

const Env = z
  .object({
    AUTH_MODE: z.enum(['dev', 'access']).default('dev'),
    PORT: z.coerce.number().int().min(0).max(65_535).default(8080),
    DATA_DIR: z.string().min(1).default('./data'),
    AI_ENGINE: z.enum(['fake', 'cli', 'codex']).default('fake'),
    DRAWING_AI_ENGINE: z.preprocess(empty, z.enum(['cli', 'codex']).optional()),
    CLAUDE_CONFIG_DIR: optional,
    CLAUDE_MODEL: z.preprocess(empty, z.string().default('claude-sonnet-5-5')),
    CLAUDE_MODEL_LIGHT: z.preprocess(empty, z.string().default('claude-haiku-5-5')),
    ACCESS_TEAM_DOMAIN: optional,
    ACCESS_AUDIENCE: optional,
    ACCESS_SYNC_AUDIENCE: optional,
    PUBLIC_URL: z.preprocess(empty, z.url().optional()),
    SEARXNG_URL: z.preprocess(empty, z.url().optional()),
    WIKIDATA_URL: z.preprocess(empty, z.url().optional()),
    PICTURE_ENGINE: z.preprocess(empty, z.enum(['cloudflare', 'codex']).default('cloudflare')),
    CODEX_HOME: optional,
    CODEX_MODEL: z.preprocess(empty, z.string().default('gpt-6-luna')),
    CODEX_TEXT_MODEL: z.preprocess(empty, z.string().default('gpt-6.2-sol')),
    CODEX_TEXT_MODEL_LIGHT: z.preprocess(empty, z.string().default('gpt-6-luna')),
    CODEX_DRAWS_UNTIL: z.preprocess(empty, z.coerce.number().min(0).max(1).default(DRAWINGS_WAIT_FROM)),
    CLOUDFLARE_ACCOUNT_ID: optional,
    CLOUDFLARE_AI_TOKEN: optional,
    PICTURE_REQUESTS_PER_DAY: z.coerce.number().int().min(0).default(20),
    GIT_SHA: z.string().default('dev'),
  })
  .superRefine((env, context) => {
    const need = (name: keyof typeof env, reason: string) => {
      if (!env[name]) context.addIssue({ code: 'custom', path: [name], message: `is needed for ${reason}` });
    };
    if (env.AUTH_MODE === 'access') {
      need('ACCESS_TEAM_DOMAIN', 'AUTH_MODE=access');
      need('ACCESS_AUDIENCE', 'AUTH_MODE=access');
      // Changes are accepted only from this address, so a wrong one would leave an app that saves nothing.
      need('PUBLIC_URL', 'AUTH_MODE=access');
      if (env.PUBLIC_URL && !env.PUBLIC_URL.startsWith('https://')) {
        context.addIssue({ code: 'custom', path: ['PUBLIC_URL'], message: 'must start with https://' });
      }
    }
    // Otherwise a missing variable would show fixture content to a real reader.
    if (env.AUTH_MODE === 'access' && env.AI_ENGINE === 'fake') {
      context.addIssue({ code: 'custom', path: ['AI_ENGINE'], message: 'fake is only for AUTH_MODE=dev' });
    }
    for (const name of ['AI_ENGINE', 'DRAWING_AI_ENGINE', 'PICTURE_ENGINE'] as const) {
      if (env[name] === 'codex') need('CODEX_HOME', `${name}=codex`);
      if (env[name] === 'cli') need('CLAUDE_CONFIG_DIR', `${name}=cli`);
    }
  });

export type EngineKind = 'fake' | 'cli' | 'codex';

export interface Config {
  auth:
    | { mode: 'dev' }
    | { mode: 'access'; teamDomain: string; audience: string; syncAudience: string | null };
  host: string;
  port: number;
  dataDir: string;
  publicUrl: string;
  ai: {
    /** Who writes recaps and answers questions: Claude Code (`cli`) or Codex. */
    engine: EngineKind;
    /** Who orders and checks pictures. */
    drawingEngine: EngineKind;
    claudeConfigDir: string | null;
    /** Model for each tier. A full id, because an alias such as "sonnet" moves on to a newer model by itself. */
    models: { main: string; light: string };
    /** Set when Codex does any of the work. `home` is the folder with its login. */
    codex: {
      home: string;
      models: { main: string; light: string };
      /** The share of its limits that drawings may use when nobody waits for them. */
      drawsUntil: number;
    } | null;
  };
  pictures: {
    searxngUrl: string | null;
    /** Between two searches, so that the engines behind SearXNG do not block the server. */
    searchGapMs: number;
    /** Set when Codex draws, with the login of `ai.codex`. */
    codex: { model: string } | null;
    cloudflare: { accountId: string; token: string } | null;
    requestsPerDay: number;
  };
  /** Where the series of a new book is looked up. */
  wikidataUrl: string | null;
  version: string;
}

/** Reads the environment once at start. Error messages name variables and never their values. */
export const loadConfig = (source: Record<string, string | undefined> = process.env): Config => {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration\n${problems.join('\n')}`);
  }
  const env = parsed.data;
  return {
    auth:
      env.AUTH_MODE === 'access'
        ? {
            mode: 'access',
            teamDomain: env.ACCESS_TEAM_DOMAIN as string,
            audience: env.ACCESS_AUDIENCE as string,
            syncAudience: env.ACCESS_SYNC_AUDIENCE ?? null,
          }
        : { mode: 'dev' },
    // Development mode has no login, so it must not be reachable from the network.
    host: env.AUTH_MODE === 'dev' ? '127.0.0.1' : '0.0.0.0',
    port: env.PORT,
    dataDir: resolve(env.DATA_DIR),
    publicUrl: env.PUBLIC_URL ?? 'http://localhost:5173',
    ai: {
      engine: env.AI_ENGINE,
      drawingEngine: env.DRAWING_AI_ENGINE ?? env.AI_ENGINE,
      claudeConfigDir: env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : null,
      models: { main: env.CLAUDE_MODEL, light: env.CLAUDE_MODEL_LIGHT },
      codex: [env.AI_ENGINE, env.DRAWING_AI_ENGINE, env.PICTURE_ENGINE].includes('codex')
        ? {
            home: resolve(env.CODEX_HOME as string),
            models: { main: env.CODEX_TEXT_MODEL, light: env.CODEX_TEXT_MODEL_LIGHT },
            drawsUntil: env.CODEX_DRAWS_UNTIL,
          }
        : null,
    },
    pictures: {
      searxngUrl: env.SEARXNG_URL ?? null,
      searchGapMs: 2_000,
      codex: env.PICTURE_ENGINE === 'codex' ? { model: env.CODEX_MODEL } : null,
      cloudflare:
        env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_AI_TOKEN
          ? { accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_AI_TOKEN }
          : null,
      requestsPerDay: env.PICTURE_REQUESTS_PER_DAY,
    },
    wikidataUrl: env.WIKIDATA_URL ?? null,
    version: env.GIT_SHA,
  };
};
