import type { AiFailureReason } from '@epigraph/shared';
import { fakeOutput } from '@epigraph/shared/fixtures/tiny-novel';
import type { AiEngine, AiRequest, AiResult, EngineStatus } from './engine';

export interface FakeEngineOptions {
  /** Waits this long before answering, to make loading states visible. */
  delayMs?: number;
  /** Return a reason to let this call fail. */
  fail?: (request: AiRequest<unknown>) => AiFailureReason | null;
  /** Return an object to use it instead of the fixture output. It is still checked with the schema. */
  answer?: (request: AiRequest<unknown>) => unknown;
}

/** Serves the outputs of the fixture novel. Keeps every request in `calls`, so tests can search prompts. */
export class FakeEngine implements AiEngine {
  readonly name = 'fake';
  readonly title = 'Claude';
  readonly calls: AiRequest<unknown>[] = [];
  private readonly options: FakeEngineOptions;

  constructor(options: FakeEngineOptions = {}) {
    this.options = options;
  }

  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    this.calls.push(request);
    const failure = (reason: AiFailureReason, message: string): AiResult<T> => ({
      ok: false,
      reason,
      resetsAt: reason === 'usage_limit' ? new Date(Date.now() + 60_000).toISOString() : null,
      message,
    });
    if (this.options.delayMs) await new Promise((done) => setTimeout(done, this.options.delayMs));
    if (request.signal?.aborted) return failure('cancelled', 'Aborted');
    const reason = this.options.fail?.(request);
    if (reason) return failure(reason, 'Failure requested by the test');
    const output = this.options.answer?.(request) ?? fakeOutput(request.task, request);
    const parsed = request.schema.safeParse(output);
    if (!parsed.success) return failure('bad_output', `No fixture output for ${request.task}`);
    const tokens = (length: number) => Math.ceil(length / 4);
    return {
      ok: true,
      data: parsed.data,
      usage: {
        inputTokens: tokens(request.system.length + request.prompt.length),
        outputTokens: tokens(JSON.stringify(output).length),
        durationMs: this.options.delayMs ?? 0,
      },
    };
  }

  status(): EngineStatus {
    return { state: 'ok', resetsAt: null, windows: [] };
  }
}
