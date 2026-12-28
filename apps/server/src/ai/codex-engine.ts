import { statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AiFailureReason, aiJsonSchema, type Timestamp } from '@epigraph/shared';
import { z } from 'zod';
import { type CodexCli, execArgs, jsonLines } from './codex-cli';
import type { AiEngine, AiRequest, AiResult, EngineStatus } from './engine';

export interface CodexEngineOptions {
  models: { main: string; light: string };
  /** From this share of a limit on, work that nobody waits for stops. */
  holdsAt: number;
}

/** Not needed for texts. The painter needs some of them for its image tool. */
const WITHOUT = ['image_generation', 'code_mode_host', 'view_image', 'goals', 'sleep_tool'];
/** Items that only carry words. Any other kind means that Codex used a tool. */
const HARMLESS = ['agent_message', 'reasoning', 'error'];

const USED_TOOL = 'Codex used a tool';

const Event = z.object({
  type: z.string(),
  message: z.string().optional(),
  error: z.object({ message: z.string().optional() }).nullish(),
  item: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cached_input_tokens: z.number().optional(),
      cache_write_input_tokens: z.number().optional(),
    })
    .optional(),
});

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Texts and checks by Codex, with the login of a ChatGPT plan. The rules of a task take the place of Codex's own
 * instructions, so it gets the same words as any other engine.
 */
export class CodexEngine implements AiEngine {
  readonly name = 'codex';
  readonly title = 'Codex';
  readonly holdsAt: number;
  private readonly cli: CodexCli;
  private readonly models: CodexEngineOptions['models'];

  constructor(cli: CodexCli, { models, holdsAt }: CodexEngineOptions) {
    this.cli = cli;
    this.models = models;
    this.holdsAt = holdsAt;
  }

  status(): EngineStatus {
    const { state, resetsAt, windows } = this.cli.account;
    const over = state === 'usage_limit' && resetsAt !== null && Date.parse(resetsAt) <= Date.now();
    // Only its time is read, never the file.
    const login = statSync(join(this.cli.home, 'auth.json'), { throwIfNoEntry: false })?.mtime;
    return {
      ...(over ? { state: 'ok', resetsAt: null } : { state, resetsAt }),
      windows,
      loginChangedAt: login?.toISOString() ?? null,
    };
  }

  checkLimits(): Promise<boolean> {
    return this.cli.refresh(0);
  }

  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const first = await this.ask(request);
    // The small models sometimes reach for a tool that is not there. Asked again, they answer.
    return !first.ok && first.message.includes(USED_TOOL) ? this.ask(request) : first;
  }

  private async ask<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const started = Date.now();
    const { task, tier, signal, images = [], timeoutMs } = request;
    const { effort = tier === 'main' ? 'medium' : 'low' } = request;
    const fail = (reason: AiFailureReason, detail: string, resetsAt: Timestamp | null = null) =>
      ({ ok: false, reason, resetsAt, message: `${task}: ${detail}` }) as const;
    const model = this.models[tier];
    let folder: string | null = null;
    try {
      folder = await mkdtemp(join(tmpdir(), 'epigraph-codex-'));
      const inFolder = (name: string) => join(folder as string, name);
      const pictures = images.map((_, index) => inFolder(`picture-${index + 1}`));
      await Promise.all([
        writeFile(inFolder('system.md'), request.system),
        writeFile(inFolder('schema.json'), JSON.stringify(aiJsonSchema(request.schema))),
        ...images.map(({ data }, index) => writeFile(pictures[index] as string, data)),
      ]);
      const args = [
        ...execArgs(model, effort, folder, WITHOUT),
        ...['--config', `model_instructions_file=${JSON.stringify(inFolder('system.md'))}`],
        ...['--output-schema', inFolder('schema.json')],
        ...pictures.flatMap((path) => ['--image', path]),
        ...['--', '-'],
      ];
      // Codex sends the pictures without names, so their order has to tell which is which.
      const order = images.map(({ key }, index) => `Attached picture ${index + 1} is ${key}.`);
      const { output, errors, isMissing } = await this.cli.run({
        args,
        cwd: folder,
        input: [...order, request.prompt].join('\n'),
        timeoutMs,
        signal,
      });
      if (signal?.aborted) return fail('cancelled', 'cancelled');
      if (isMissing) return fail('temporary', 'the codex program was not found');

      const events = jsonLines(output).flatMap((line) => Event.safeParse(line).data ?? []);
      const tool = events.find(({ item }) => item && !HARMLESS.includes(item.type))?.item?.type;
      if (tool) return fail('bad_output', `${USED_TOOL} (${tool.slice(0, 40)})`);
      const usage = events.findLast((event) => event.usage)?.usage;
      const answer = events.findLast(({ item }) => item?.type === 'agent_message')?.item?.text;
      if (!usage || answer === undefined) {
        const said = [errors, ...events.flatMap(({ message, error }) => [message, error?.message])].join(
          '\n',
        );
        const limit = await this.cli.learn(said);
        if (limit) return fail(limit.state, limit.state, limit.resetsAt);
        const isLate = Date.now() - started >= timeoutMs;
        return isLate ? fail('timed_out', `no result after ${timeoutMs} ms`) : fail('temporary', 'no answer');
      }
      this.cli.worked();
      const parsed = request.schema.safeParse(parse(answer));
      if (!parsed.success) {
        const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'root'))];
        return fail('bad_output', `does not match the schema at ${fields.slice(0, 5).join(', ')}`);
      }
      return {
        ok: true,
        data: parsed.data,
        usage: {
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cached_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_write_input_tokens ?? 0,
          model,
          durationMs: Date.now() - started,
        },
      };
    } catch (error) {
      // Only the working folder can throw. Its error codes hold no content.
      return fail('temporary', `not started: ${(error as NodeJS.ErrnoException).code}`);
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  }
}
