import type { AiFailureReason, AiStatus, AiTask, Timestamp } from '@epigraph/shared';
import type { ZodType } from 'zod';

export interface ImageInput {
  /** The key that the prompt uses for this picture. */
  key: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Uint8Array;
}

export type Effort = 'low' | 'medium';

export interface AiRequest<T> {
  /** For the log, for usage and for the fake engine. Not sent to the AI. */
  task: AiTask;
  /** The chapter key of a recap or audit, or the text of a question. Not sent to the AI. */
  subject: string;
  system: string;
  prompt: string;
  images?: ImageInput[];
  schema: ZodType<T>;
  /** `main` writes recaps and answers. `light` is a smaller model for checks. */
  tier: 'main' | 'light';
  /** How long the model thinks. Without it each engine takes what suits the tier. */
  effort?: Effort;
  signal?: AbortSignal;
  timeoutMs: number;
}

export interface Usage {
  /** All input, also what came from the cache of the AI service or was written to it. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** The full id, because an alias such as "sonnet" moves on to newer models. */
  model?: string | null;
  durationMs: number;
}

export type AiResult<T> =
  | { ok: true; data: T; usage: Usage }
  | {
      ok: false;
      reason: AiFailureReason;
      /** Only for `usage_limit`, and null when the engine did not say. */
      resetsAt: Timestamp | null;
      /** For the log. Never contains the prompt or the answer. */
      message: string;
    };

export type EngineStatus = Omit<AiStatus, 'checkedAt'> & {
  /**
   * When the login was last written, by a person or by a refresh. A later time than that of a limit can mean
   * another account, so the limit is worth a new try. Missing when the engine has no login.
   */
  loginChangedAt?: Timestamp | null;
};

/** The only way to the AI. Calls never throw: every failure is an `AiResult`. */
export interface AiEngine {
  readonly name: string;
  /** What the reader calls the service. */
  readonly title: string;
  /**
   * From this share of any limit on, work that nobody waits for stops. Without it the rules for recaps and
   * questions count, which know a session and a week.
   */
  readonly holdsAt?: number;
  run<T>(request: AiRequest<T>): Promise<AiResult<T>>;
  /** What the engine last learned about its limits and login. Does not call the AI. */
  status(): EngineStatus;
  /**
   * Asks how much of the limits is used, without using any of it. Other programs share the limits, so what the
   * last call said gets old. Answers false when nothing was learned. Missing when the engine cannot ask.
   */
  checkLimits?(): Promise<boolean>;
}
