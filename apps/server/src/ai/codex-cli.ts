import { type ChildProcess, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import type { AiStatus, Timestamp } from '@epigraph/shared';
import { z } from 'zod';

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
];

/** Arguments of every `codex exec` here. `without` names features that this use does not need either. */
export const execArgs = (model: string, effort: string, folder: string, without: string[] = []): string[] =>
  [
    ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules'],
    ['--sandbox', 'read-only', '--web-search', 'disabled'],
    [...WITHOUT, ...without].flatMap((feature) => ['--disable', feature]),
    ['--model', model, '--effort', effort, '--cd', folder],
  ].flat();

export type CodexAccount = Omit<AiStatus, 'loginExpiresAt'>;

export interface CodexRun {
  args: string[];
  cwd: string;
  input: string;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
  /** Ends the run as soon as the output holds what is needed. */
  isDone?: (output: string) => boolean;
}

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

export const jsonLines = (output: string): unknown[] =>
  output.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

/** The `codex` program with one login. Drawing and texts share it, so that both know the same limits. */
export class CodexCli {
  private last: CodexAccount = { state: 'ok', resetsAt: null, windows: [], checkedAt: null };
  private askedAt = 0;
  private asking: Promise<boolean> | null = null;
  /** Folder with the login of Codex. It is used for nothing else. */
  readonly home: string;
  private readonly bin: string;

  constructor({ home, bin = 'codex' }: { home: string; bin?: string }) {
    this.home = home;
    this.bin = bin;
  }

  get account(): CodexAccount {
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

  /** Call it after a run that worked. */
  worked(): void {
    this.last = { ...this.last, state: 'ok', resetsAt: null };
  }

  /** Learns from what Codex said about a run that failed. Null when it was neither the login nor a limit. */
  async learn(
    said: string,
  ): Promise<{ state: 'login_required' | 'usage_limit'; resetsAt: Timestamp | null } | null> {
    if (NEEDS_LOGIN.test(said)) {
      this.last = { ...this.last, state: 'login_required', resetsAt: null };
      return { state: 'login_required', resetsAt: null };
    }
    if (!LIMIT_REACHED.test(said)) return null;
    await this.refresh(0);
    const resets = this.last.windows
      .filter(({ used }) => used >= 0.99)
      .flatMap(({ resetsAt }) => resetsAt ?? []);
    const inAnHour = new Date(Date.now() + 60 * 60_000).toISOString();
    const resetsAt = resets.sort().at(-1) ?? inAnHour;
    this.last = { ...this.last, state: 'usage_limit', resetsAt };
    return { state: 'usage_limit', resetsAt };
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
    const { output, isMissing } = await this.run({
      args: ['app-server'],
      cwd: tmpdir(),
      input: `${ask.map((line) => JSON.stringify(line)).join('\n')}\n`,
      timeoutMs: LIMITS_TIMEOUT_MS,
      isDone: isAnswered,
    });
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
    const windows = [limits.primary, limits.secondary].flatMap((window): CodexAccount['windows'] => {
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
  run({ args, cwd, input, timeoutMs, signal, isDone }: CodexRun): Promise<{
    output: string;
    errors: string;
    isMissing: boolean;
  }> {
    return new Promise((resolve) => {
      let output = '';
      let errors = '';
      let isMissing = false;
      const { bin, home } = this;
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
        if (isMissing) this.last = { ...this.last, state: 'unavailable' };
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

const signalGroup = ({ pid }: ChildProcess, signal: NodeJS.Signals): void => {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Nothing of the group is left.
  }
};
