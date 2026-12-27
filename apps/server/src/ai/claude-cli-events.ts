import type { AiFailureReason, AiStatus, Timestamp } from '@epigraph/shared';
import { z } from 'zod';
import type { Usage } from './engine';

/** What one run of `claude -p` ended with. `detail` holds codes only, never text from the AI. */
export type CliOutcome =
  | { ok: true; output: unknown; usage: Omit<Usage, 'durationMs'>; loginExpiresAt: Timestamp | null }
  | { ok: false; reason: AiFailureReason; resetsAt: Timestamp | null; detail: string };

type Windows = AiStatus['windows'];

const Line = z.looseObject({ type: z.string(), subtype: z.string().optional() });
const Init = z.object({ tools: z.array(z.unknown()), mcp_servers: z.array(z.unknown()).default([]) });
// A field in a new form must not hide that a limit was reached, so each one can fail on its own.
const seconds = z.number().nullish().catch(null);
const RateLimit = z.object({
  rate_limit_info: z.object({
    status: z.string(),
    rateLimitType: z.string().nullish().catch(null),
    resetsAt: seconds,
    unifiedWindows: z
      .record(z.string(), z.object({ utilization: z.number().nullish().catch(null), resetsAt: seconds }))
      .nullish()
      .catch(null),
  }),
});
const AssistantError = z.object({ error: z.string() });
const tokens = z.number().nullish();
const Result = z.object({
  subtype: z.string(),
  is_error: z.boolean(),
  stop_reason: z.string().nullish().catch(null),
  structured_output: z.unknown().optional(),
  api_error_status: z.number().nullish().catch(null),
  credential_expires_at: z.string().nullish().catch(null),
  usage: z
    .object({
      input_tokens: tokens,
      cache_creation_input_tokens: tokens,
      cache_read_input_tokens: tokens,
      output_tokens: tokens,
    })
    .nullish()
    .catch(null),
  /** By the full id of each model that worked on the answer. */
  modelUsage: z.record(z.string(), z.unknown()).nullish().catch(null),
});

/** The longest known window is a week. A much later time is a mistake, and all work would wait for it. */
const MAX_WINDOW_MS = 32 * 24 * 60 * 60 * 1000;

const fromSeconds = (value: number | null | undefined): Timestamp | null => {
  if (!value) return null;
  // Seconds stay below this number for thousands of years, so a larger one is in milliseconds.
  const time = value > 1e11 ? value : value * 1000;
  return Math.abs(time - Date.now()) > MAX_WINDOW_MS ? null : new Date(time).toISOString();
};

const LoginAnswer = z.object({ loginExpiresAt: z.string() });
const UsageAnswer = z.object({ result: z.string() });
const USAGE_LINE =
  /^Current (session|week \(all models\)): (\d+(?:\.\d+)?)% used(?:.*\bresets (?:([A-Z][a-z]{2}) (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d{2}))?(am|pm) \(UTC\))?/gm;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the answer of `claude -p /usage`, which costs nothing. It is written for people and names no year, so
 * anything unexpected gives null and the last known limits stay.
 */
export const readUsage = (output: string, at = Date.now()): Windows | null => {
  let text: string;
  try {
    text = UsageAnswer.parse(JSON.parse(output)).result;
  } catch {
    return null;
  }
  const windows = [...text.matchAll(USAGE_LINE)].map(([, name, used, month, day, hour, minute, half]) => {
    let resetsAt: Timestamp | null = null;
    if (hour) {
      const today = new Date(at);
      const hours = (Number(hour) % 12) + (half === 'pm' ? 12 : 0);
      const date = (year: number) =>
        Date.UTC(
          year,
          month ? MONTHS.indexOf(month) : today.getUTCMonth(),
          day ? Number(day) : today.getUTCDate(),
          hours,
          Number(minute ?? 0),
        );
      let time = date(today.getUTCFullYear());
      if (month && time < at - DAY_MS) time = date(today.getUTCFullYear() + 1);
      if (!month && time < at) time += DAY_MS;
      if (Math.abs(time - at) < MAX_WINDOW_MS) resetsAt = new Date(time).toISOString();
    }
    return {
      name: name === 'session' ? ('session' as const) : ('week' as const),
      used: Number(used) / 100,
      resetsAt,
    };
  });
  return windows.length > 0 ? windows : null;
};

/** Reads when the login ends from `claude auth status --json`. Nothing else of the answer is kept. */
export const readLoginEnd = (output: string): Timestamp | null => {
  try {
    return fromText(LoginAnswer.parse(JSON.parse(output)).loginExpiresAt);
  } catch {
    return null;
  }
};

const fromText = (value: string | null | undefined): Timestamp | null => {
  const time = Date.parse(value ?? '');
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

const windowName = (name: string): Windows[number]['name'] =>
  name === 'five_hour' ? 'session' : name === 'seven_day' ? 'week' : 'other';

const REASONS: Record<string, AiFailureReason> = {
  authentication_failed: 'login_required',
  oauth_org_not_allowed: 'access_denied',
  account_on_hold: 'access_denied',
  billing_error: 'access_denied',
  invalid_request: 'bad_request',
  model_not_found: 'bad_request',
  max_output_tokens: 'bad_request',
};
const STATUS_REASONS: Record<number, AiFailureReason> = {
  400: 'bad_request',
  401: 'login_required',
  403: 'access_denied',
  404: 'bad_request',
  413: 'bad_request',
};

const fail = (reason: AiFailureReason, detail: string, resetsAt: Timestamp | null = null): CliOutcome => ({
  ok: false,
  reason,
  resetsAt,
  detail,
});

/** Collects the lines of `--output-format stream-json`. Unknown types are ignored, and so is their order. */
export class CliEvents {
  /** Set when the CLI offers anything besides the schema tool, for example a search. Stop the run then. */
  unsafe = false;
  /** Null when the CLI did not report its limits. */
  windows: Windows | null = null;
  result: z.infer<typeof Result> | null = null;
  private checked = false;
  private apiError: string | null = null;
  private limitsReported = false;
  private rejected: z.infer<typeof RateLimit>['rate_limit_info'] | null = null;

  add(text: string): void {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return;
    }
    const line = Line.safeParse(json);
    if (!line.success) return;
    const { type, subtype } = line.data;
    if (type === 'system' && subtype === 'init') {
      const init = Init.safeParse(json);
      this.checked = true;
      this.unsafe ||=
        !init.success ||
        init.data.mcp_servers.length > 0 ||
        init.data.tools.some((tool) => tool !== 'StructuredOutput');
    } else if (type === 'rate_limit_event') {
      const event = RateLimit.safeParse(json);
      if (!event.success) return;
      const info = event.data.rate_limit_info;
      this.limitsReported = true;
      // `allowed` and `allowed_warning` let the request through.
      this.rejected = info.status.startsWith('allowed') ? null : info;
      if (info.unifiedWindows) {
        this.windows = Object.entries(info.unifiedWindows).map(([name, window]) => ({
          name: windowName(name),
          used: Math.max(0, window.utilization ?? 0),
          resetsAt: fromSeconds(window.resetsAt),
        }));
      }
    } else if (type === 'assistant') {
      const event = AssistantError.safeParse(json);
      if (event.success) this.apiError = event.data.error;
    } else if (type === 'result') {
      this.result = Result.safeParse(json).data ?? null;
    }
  }

  /** The limit that stopped a run without an answer, or null when the last report let it through. */
  limit(detail: string): CliOutcome | null {
    if (!this.rejected) return null;
    const { rateLimitType, resetsAt, unifiedWindows } = this.rejected;
    const reset = fromSeconds(resetsAt) ?? fromSeconds(unifiedWindows?.[rateLimitType ?? '']?.resetsAt);
    const text = `${detail}, limit ${rateLimitType ?? 'unknown'}, resetsAt ${resetsAt ?? 'unknown'}`;
    return fail('usage_limit', text, reset);
  }

  outcome(): CliOutcome {
    if (this.unsafe) return fail('bad_request', 'the CLI offered a tool or an MCP server');
    const { result } = this;
    if (!result) return this.limit('no result line') ?? fail('temporary', 'no result line');
    if (result.stop_reason === 'refusal') return fail('refused', 'refusal');
    // "success" with is_error is how a failed login or a reached limit looks.
    if (result.subtype === 'success' && !result.is_error) {
      if (!this.checked) return fail('bad_request', 'the CLI did not list its tools');
      if (result.structured_output == null) return fail('bad_output', 'no structured output');
      const usage = result.usage;
      return {
        ok: true,
        output: result.structured_output,
        usage: {
          inputTokens:
            (usage?.input_tokens ?? 0) +
            (usage?.cache_creation_input_tokens ?? 0) +
            (usage?.cache_read_input_tokens ?? 0),
          outputTokens: usage?.output_tokens ?? 0,
          cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
          model: Object.keys(result.modelUsage ?? {})[0] ?? null,
        },
        loginExpiresAt: fromText(result.credential_expires_at),
      };
    }
    if (result.subtype === 'error_max_structured_output_retries') return fail('bad_output', result.subtype);

    // An API error stays set after the CLI recovered from it, so it only counts for a failed result.
    const status = result.api_error_status ?? null;
    const detail = `${result.subtype}, error ${this.apiError ?? 'none'}, status ${status ?? 'none'}`;
    const reason = this.apiError === null ? STATUS_REASONS[status ?? 0] : REASONS[this.apiError];
    if (reason) return fail(reason, detail);
    const limit = this.limit(detail);
    if (limit) return limit;
    const limited = this.apiError === 'rate_limit' || status === 429;
    // With a report that lets requests through it is a short throttle. Without any report nobody knows, and
    // a limit of the plan would let every waiting job fail one after the other.
    if (limited && !this.limitsReported) return fail('usage_limit', `${detail}, no limits reported`);
    return fail('temporary', detail);
  }
}
