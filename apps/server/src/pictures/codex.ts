import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PainterAccount } from '@epigraph/shared';
import sharp from 'sharp';
import { z } from 'zod';
import type { Drawing, DrawingRequest, Painter } from './painter';

export interface CodexPainterOptions {
  bin?: string;
  /** Folder with the login of Codex. It is used for nothing else. */
  home: string;
  /** Only passes the order on to the image tool, so a small model is enough. */
  model: string;
  timeoutMs?: number;
}

const DRAW_TIMEOUT_MS = 200_000;
const LIMITS_TIMEOUT_MS = 20_000;
const KILL_AFTER_MS = 2_000;
const MAX_OUTPUT = 4_000_000;

/**
 * Codex is an agent for programmers. Here it gets no terminal, no web and no plugins: the words of a book must
 * never be able to start anything on the server.
 */
const WITHOUT = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'hooks',
  'multi_agent',
  'browser_use',
  'computer_use',
].flatMap((feature) => ['--disable', feature]);

const Event = z.object({
  type: z.string(),
  thread_id: z
    .string()
    .regex(/^[\w-]+$/)
    .optional(),
  message: z.string().optional(),
  error: z.object({ message: z.string().optional() }).nullish(),
});

const Window = z
  .object({
    usedPercent: z.number(),
    windowDurationMins: z.number().nullish(),
    resetsAt: z.number().nullish(),
  })
  .nullish();
const LimitsAnswer = z.object({
  id: z.literal(2),
  result: z.object({ rateLimits: z.object({ primary: Window, secondary: Window }) }).optional(),
  error: z.object({ message: z.string() }).optional(),
});

const NEEDS_LOGIN =
  /not logged in|authentication required|\b401\b|unauthorized|log ?in again|token.*(expired|revoked)/i;
const LIMIT_REACHED = /usage limit|rate limit|limit reached|out of credits/i;
const A_DAY = 24 * 60;

const jsonLines = (output: string): unknown[] =>
  output.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

const isWide = ({ width, height }: DrawingRequest): boolean => width > height * 1.1;

/** The picture in a file a tenth as large, or null when it is damaged or not as wide as it should be. */
const inShape = async (picture: Buffer, wide: boolean): Promise<Buffer | null> => {
  try {
    const { data, info } = await sharp(picture).webp({ quality: 90 }).toBuffer({ resolveWithObject: true });
    return wide && info.width < info.height * 1.1 ? null : data;
  } catch {
    return null;
  }
};

/** Draws with the image tool of Codex, on the ChatGPT plan that is logged in there. */
export class CodexPainter implements Painter {
  readonly name = 'codex';
  readonly title = 'Codex';
  readonly drawsFromPortraits = true;
  private last: PainterAccount = { state: 'ok', resetsAt: null, windows: [], checkedAt: null };
  private askedAt = 0;
  private asking: Promise<boolean> | null = null;
  private readonly options: Required<CodexPainterOptions>;

  constructor(options: CodexPainterOptions) {
    this.options = { bin: 'codex', timeoutMs: DRAW_TIMEOUT_MS, ...options };
  }

  account(): PainterAccount {
    return this.last;
  }

  async refresh(olderThanMs: number): Promise<boolean> {
    if (this.asking) return this.asking;
    if (Date.now() - this.askedAt < olderThanMs) return false;
    this.askedAt = Date.now();
    this.asking = this.readLimits().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  async draw(request: DrawingRequest, signal: AbortSignal): Promise<Drawing> {
    const folder = await mkdtemp(join(tmpdir(), 'epigraph-codex-'));
    let made: string | null = null;
    try {
      const paths = request.references.map((_, index) => join(folder, `reference-${index + 1}.jpg`));
      await Promise.all(paths.map((path, index) => writeFile(path, request.references[index] as Uint8Array)));
      const order = [
        'Call the image generation tool exactly once, with the text inside <picture> as its prompt, unchanged.',
        paths.length > 0
          ? `Pass these reference images to it in this order: ${paths.join(', ')}.`
          : 'Pass no reference images.',
        'Then answer with the single word done. Do nothing else.',
        `\n<picture>\n${isWide(request) ? 'Landscape picture, 16:9.' : 'Square picture, 1:1.'} ${request.prompt}\n</picture>`,
      ].join(' ');
      const { model, timeoutMs } = this.options;
      const args = [
        ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules'],
        ['--sandbox', 'read-only', '--web-search', 'disabled', ...WITHOUT],
        ['--model', model, '--effort', 'low', '--cd', folder, '-'],
      ].flat();
      const { output, errors, isMissing } = await this.run(args, folder, order, timeoutMs, signal);
      signal.throwIfAborted();
      if (isMissing) {
        this.last = { ...this.last, state: 'unavailable' };
        return { ok: false, reason: 'quota' };
      }
      const events = jsonLines(output).flatMap((line) => Event.safeParse(line).data ?? []);
      const thread = events.find(({ thread_id }) => thread_id)?.thread_id;
      if (thread) made = join(this.options.home, 'generated_images', thread);
      const picture = made && (await newestPicture(made));
      if (picture) {
        this.last = { ...this.last, state: 'ok', resetsAt: null };
        const data = await inShape(picture, isWide(request));
        if (!data) console.warn('Codex drew a picture that is damaged or has the wrong shape');
        return data ? { ok: true, data } : { ok: false, reason: 'failed' };
      }
      const said = [errors, ...events.flatMap(({ message, error }) => [message, error?.message])].join('\n');
      const reason = await this.learn(said);
      console.warn(`Codex drew nothing (${reason}): ${said.trim().slice(-300) || 'no message'}`);
      return { ok: false, reason };
    } finally {
      await rm(folder, { recursive: true, force: true });
      if (made) await rm(made, { recursive: true, force: true });
    }
  }

  /** Why nothing was drawn. */
  private async learn(said: string): Promise<'quota' | 'failed'> {
    if (NEEDS_LOGIN.test(said)) {
      this.last = { ...this.last, state: 'login_required', resetsAt: null };
      return 'quota';
    }
    if (!LIMIT_REACHED.test(said)) return 'failed';
    await this.refresh(0);
    const resets = this.last.windows
      .filter(({ used }) => used >= 0.99)
      .flatMap(({ resetsAt }) => resetsAt ?? []);
    const inAnHour = new Date(Date.now() + 60 * 60_000).toISOString();
    this.last = { ...this.last, state: 'usage_limit', resetsAt: resets.sort().at(-1) ?? inAnHour };
    return 'quota';
  }

  private async readLimits(): Promise<boolean> {
    const ask = [
      {
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'epigraph', title: 'Epigraph', version: '1.0.0' } },
      },
      { method: 'initialized', params: {} },
      { id: 2, method: 'account/rateLimits/read', params: null },
    ];
    const isAnswered = (output: string) =>
      jsonLines(output).some((line) => LimitsAnswer.safeParse(line).success);
    const { output, isMissing } = await this.run(
      ['app-server'],
      tmpdir(),
      `${ask.map((line) => JSON.stringify(line)).join('\n')}\n`,
      LIMITS_TIMEOUT_MS,
      undefined,
      isAnswered,
    );
    const checkedAt = new Date().toISOString();
    if (isMissing) {
      this.last = { ...this.last, state: 'unavailable', checkedAt };
      return true;
    }
    const answer = jsonLines(output).flatMap((line) => LimitsAnswer.safeParse(line).data ?? [])[0];
    if (answer?.error && NEEDS_LOGIN.test(answer.error.message)) {
      this.last = { state: 'login_required', resetsAt: null, windows: [], checkedAt };
      return true;
    }
    const limits = answer?.result?.rateLimits;
    if (!limits) return false;
    const windows = [limits.primary, limits.secondary].flatMap((window): PainterAccount['windows'] => {
      if (!window) return [];
      const minutes = window.windowDurationMins ?? 0;
      return [
        {
          name: minutes === 0 ? 'other' : minutes <= A_DAY ? 'session' : 'week',
          used: Math.max(0, window.usedPercent / 100),
          resetsAt: window.resetsAt ? new Date(window.resetsAt * 1000).toISOString() : null,
        },
      ];
    });
    this.last = { state: 'ok', resetsAt: null, windows, checkedAt };
    return true;
  }

  /** Runs Codex and waits until it ends, or until `isDone` finds what it needs in the output. */
  private run(
    args: string[],
    cwd: string,
    input: string,
    timeoutMs: number,
    signal?: AbortSignal,
    isDone?: (output: string) => boolean,
  ): Promise<{ output: string; errors: string; isMissing: boolean }> {
    return new Promise((resolve) => {
      let output = '';
      let errors = '';
      let isMissing = false;
      const { bin, home } = this.options;
      const child = spawn(bin, args, {
        cwd,
        // Its own process group, so that programs it started end together with it.
        detached: true,
        // Nothing is inherited: an API key in the environment would replace the login and cost money.
        env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', HOME: home, CODEX_HOME: home },
      });
      let force: NodeJS.Timeout | undefined;
      const stop = () => {
        if (force) return;
        signalGroup(child, 'SIGTERM');
        force = setTimeout(() => signalGroup(child, 'SIGKILL'), KILL_AFTER_MS);
      };
      const timeout = setTimeout(stop, timeoutMs);
      const onServerExit = () => signalGroup(child, 'SIGKILL');
      process.once('exit', onServerExit);
      signal?.addEventListener('abort', stop);
      if (signal?.aborted) stop();
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timeout);
        clearTimeout(force);
        signal?.removeEventListener('abort', stop);
        process.off('exit', onServerExit);
        signalGroup(child, 'SIGKILL');
        resolve({ output, errors, isMissing });
      };
      child.once('error', (error: NodeJS.ErrnoException) => {
        isMissing = error.code === 'ENOENT';
        end();
      });
      child.once('exit', () => setTimeout(end, 200));
      child.once('close', end);
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (output.length < MAX_OUTPUT) output += chunk;
        if (isDone?.(output)) stop();
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        errors = (errors + chunk).slice(-4_000);
      });
      // The process can end before it has read everything.
      child.stdin.on('error', () => undefined);
      // The server mode of Codex ends when its input ends, before it has answered.
      if (isDone) child.stdin.write(input);
      else child.stdin.end(input);
    });
  }
}

/** Codex keeps what its image tool made in a folder for each run. */
const newestPicture = async (folder: string): Promise<Buffer | null> => {
  const names = await readdir(folder).catch(() => []);
  const name = names
    .filter((item) => /\.(png|jpe?g|webp)$/i.test(item))
    .sort()
    .at(-1);
  return name ? readFile(join(folder, name)) : null;
};

const signalGroup = ({ pid }: ChildProcess, signal: NodeJS.Signals): void => {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Nothing of the group is left.
  }
};
