import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AiFailureReason, aiJsonSchema, type Timestamp } from '@epigraph/shared';
import { CliEvents, type CliOutcome, readLoginEnd, readUsage } from './claude-cli-events';
import type { AiEngine, AiRequest, AiResult, EngineStatus, ImageInput } from './engine';

export interface ClaudeCliOptions {
  /** Folder with the login. Must be persistent and writable, because the CLI refreshes the login there. */
  configDir: string;
  models: { main: string; light: string };
  /** Name or path of the program. Only tests change it. */
  bin?: string;
  /** Time between SIGTERM and SIGKILL. */
  killAfterMs?: number;
}

/** Linux limits one argument to 128 KiB. */
const MAX_ARGUMENT_BYTES = 120_000;
/** The CLI reads at most 10 MB from stdin. */
const MAX_INPUT_BYTES = 10_000_000;
/** Far above any answer. Without it a line that never ends would fill the memory of the server. */
const MAX_LINE_LENGTH = 8_000_000;
/** How long to wait for late events after the result line, and for the process to end by itself. */
const AFTER_RESULT_MS = 2_000;
const EXIT_MS = 35_000;
const CHECK_TIMEOUT_MS = 20_000;

/** Runs `claude -p` with every tool off and its own login folder. One process per request. */
export class ClaudeCliEngine implements AiEngine {
  readonly name = 'claude-cli';
  readonly title = 'Claude';
  private readonly options: Required<ClaudeCliOptions>;
  private last: EngineStatus = { state: 'ok', resetsAt: null, windows: [], loginExpiresAt: null };
  /** Version of the login file when the login failed. A different one means that somebody signed in. */
  private failedLogin: number | null = null;

  constructor(options: ClaudeCliOptions) {
    this.options = { bin: 'claude', killAfterMs: 5_000, ...options };
  }

  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const started = Date.now();
    const outcome = await this.execute(request).catch(
      // Only the working folder and process creation can throw. Their error codes hold no content.
      (error: NodeJS.ErrnoException): CliOutcome => failure('temporary', `not started: ${error.code}`),
    );
    this.learn(outcome);
    if (!outcome.ok) {
      const { reason, resetsAt, detail } = outcome;
      return { ok: false, reason, resetsAt, message: `${request.task}: ${detail}` };
    }
    const parsed = request.schema.safeParse(outcome.output);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'root'))];
      const message = `${request.task}: does not match the schema at ${fields.slice(0, 5).join(', ')}`;
      return { ok: false, reason: 'bad_output', resetsAt: null, message };
    }
    return {
      ok: true,
      data: parsed.data,
      usage: { ...outcome.usage, durationMs: Date.now() - started },
    };
  }

  status(): EngineStatus {
    const { state, resetsAt } = this.last;
    const login = this.loginVersion();
    const over =
      (state === 'usage_limit' && resetsAt !== null && Date.parse(resetsAt) <= Date.now()) ||
      (state === 'login_required' && login !== this.failedLogin);
    const loginChangedAt = login === null ? null : new Date(login).toISOString();
    return { ...this.last, ...(over ? { state: 'ok', resetsAt: null } : {}), loginChangedAt };
  }

  async checkLimits(): Promise<boolean> {
    const usage = await this.ask(
      [
        ['-p', '/usage', '--output-format', 'json', '--tools', '', '--strict-mcp-config'],
        ['--setting-sources', '', '--no-session-persistence', '--permission-prompts', 'none'],
      ].flat(),
    );
    const windows = usage === null ? null : readUsage(usage);
    if (windows) this.last = { ...this.last, windows };
    // One after the other, because the first one may renew the login file.
    const login = await this.ask(['auth', 'status', '--json']);
    const loginExpiresAt = login === null ? null : readLoginEnd(login);
    if (loginExpiresAt) this.last = { ...this.last, loginExpiresAt };
    return windows !== null;
  }

  /** The output of a command that uses nothing of the limits, or null when it failed. */
  private ask(args: string[]): Promise<string | null> {
    // The times in the answers are local ones.
    const options = { cwd: tmpdir(), env: { ...this.environment(), TZ: 'UTC' }, timeout: CHECK_TIMEOUT_MS };
    return new Promise((resolve) => {
      const child = execFile(this.options.bin, args, options, (error, output) =>
        resolve(error ? null : output),
      );
      child.stdin?.on('error', () => undefined);
      child.stdin?.end();
    });
  }

  /** Nothing is inherited: ANTHROPIC_API_KEY would silently replace the login and cost money. */
  private environment(): Record<string, string> {
    const { configDir } = this.options;
    return {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      HOME: configDir,
      CLAUDE_CONFIG_DIR: configDir,
      CLAUDE_CODE_MAX_RETRIES: '3',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_ARTIFACT: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_UPDATES: '1',
    };
  }

  /** Changes when the login file is written. The file is never opened. */
  private loginVersion(): number | null {
    return (
      statSync(join(this.options.configDir, '.credentials.json'), { throwIfNoEntry: false })?.mtimeMs ?? null
    );
  }

  private learn(outcome: CliOutcome): void {
    if (outcome.ok) {
      const loginExpiresAt = outcome.loginExpiresAt ?? this.last.loginExpiresAt;
      this.last = { ...this.last, state: 'ok', resetsAt: null, loginExpiresAt };
      return;
    }
    const { reason, resetsAt, detail } = outcome;
    if (reason === 'usage_limit' || reason === 'login_required' || reason === 'access_denied') {
      this.last = { ...this.last, state: reason, resetsAt };
      if (reason === 'login_required') this.failedLogin = this.loginVersion();
    } else if (detail === NOT_INSTALLED) {
      this.last = { ...this.last, state: 'unavailable', resetsAt: null };
    }
  }

  private async execute<T>(request: AiRequest<T>): Promise<CliOutcome> {
    if (request.signal?.aborted) return failure('cancelled', 'cancelled');
    const schema = JSON.stringify(aiJsonSchema(request.schema));
    const input = inputLine(request);
    if (
      Buffer.byteLength(request.system) > MAX_ARGUMENT_BYTES ||
      Buffer.byteLength(schema) > MAX_ARGUMENT_BYTES
    ) {
      return failure('bad_request', 'the system prompt or the schema is too long');
    }
    if (Buffer.byteLength(input) > MAX_INPUT_BYTES) return failure('bad_request', 'the prompt is too long');

    const { models, bin } = this.options;
    const folder = await mkdtemp(join(tmpdir(), 'epigraph-claude-'));
    const child = spawn(
      bin,
      [
        ['-p', '--model', models[request.tier]],
        // Smaller models do not all know effort levels.
        request.tier === 'main' ? ['--effort', 'medium'] : [],
        ['--tools', '', '--strict-mcp-config', '--setting-sources', ''],
        ['--disable-slash-commands', '--no-session-persistence', '--permission-prompts', 'none'],
        ['--system-prompt', request.system, '--json-schema', schema],
        ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
      ].flat(),
      {
        cwd: folder,
        // Its own process group, so that programs it started end together with it.
        detached: true,
        env: this.environment(),
      },
    );
    // A process that is slow to end after its answer must not outlive the server.
    const onServerExit = () => signalGroup(child, 'SIGTERM');
    process.once('exit', onServerExit);
    child.once('exit', () => {
      process.off('exit', onServerExit);
      signalGroup(child, 'SIGKILL');
    });
    child.once('close', () => {
      process.off('exit', onServerExit);
      void rm(folder, { recursive: true, force: true }).catch(() => undefined);
    });
    return this.follow(child, input, request);
  }

  private follow(
    child: ChildProcessWithoutNullStreams,
    input: string,
    { signal, timeoutMs }: Pick<AiRequest<unknown>, 'signal' | 'timeoutMs'>,
  ): Promise<CliOutcome> {
    const events = new CliEvents();
    return new Promise((resolve) => {
      let lateEvents: NodeJS.Timeout | undefined;
      let ended = false;

      const settle = (outcome: CliOutcome) => {
        clearTimeout(timeout);
        clearTimeout(lateEvents);
        signal?.removeEventListener('abort', onAbort);
        if (events.windows) this.last = { ...this.last, windows: events.windows };
        resolve(outcome);
      };
      const stop = async (outcome: CliOutcome) => {
        if (ended) return;
        ended = true;
        await terminate(child, this.options.killAfterMs);
        settle(outcome);
      };
      const finish = () => {
        if (ended) return;
        ended = true;
        settle(events.outcome());
      };
      const onAbort = () => void stop(failure('cancelled', 'cancelled'));
      const timeout = setTimeout(() => {
        const detail = `no result after ${timeoutMs} ms`;
        if (events.result) finish();
        else void stop(events.limit(detail) ?? failure('timed_out', detail));
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort);
      if (signal?.aborted) onAbort();

      child.once('error', (error: NodeJS.ErrnoException) => {
        if (ended) return;
        ended = true;
        settle(failure('temporary', error.code === 'ENOENT' ? NOT_INSTALLED : `not started: ${error.code}`));
      });
      child.once('close', finish);

      // Not `readline`: it also splits at U+2028, which JSON allows inside a string.
      let rest = '';
      let endless = false;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        if (endless) return;
        const lines = chunk.split('\n');
        lines[0] = rest + lines[0];
        rest = lines.pop() ?? '';
        for (const line of lines) events.add(line);
        if (rest.length > MAX_LINE_LENGTH) {
          endless = true;
          rest = '';
          void stop(failure('bad_output', 'a line of the output is too long'));
        } else if (events.unsafe) void stop(events.outcome());
        else if (events.result && !lateEvents && !ended) {
          lateEvents = setTimeout(finish, AFTER_RESULT_MS);
          const overdue = setTimeout(() => void terminate(child, this.options.killAfterMs), EXIT_MS);
          child.once('close', () => clearTimeout(overdue));
        }
      });
      child.stdout.once('end', () => events.add(rest));
      // Drained so that a full pipe cannot block the process. Not logged, because its content is unknown.
      child.stderr.resume();
      // The process can end before it has read everything. Its events say why.
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    });
  }
}

const NOT_INSTALLED = 'the claude program was not found';

const failure = (reason: AiFailureReason, detail: string, resetsAt: Timestamp | null = null): CliOutcome => ({
  ok: false,
  reason,
  resetsAt,
  detail,
});

/** Signals the process and everything it started. */
const signalGroup = ({ pid }: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void => {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Nothing of the group is left.
  }
};

/** SIGTERM first: SIGKILL during a refresh of the login can leave its lock behind. */
const terminate = (child: ChildProcessWithoutNullStreams, killAfterMs: number): Promise<void> =>
  new Promise((resolve) => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return resolve();
    const kill = setTimeout(() => signalGroup(child, 'SIGKILL'), killAfterMs);
    child.once('exit', () => {
      clearTimeout(kill);
      resolve();
    });
    signalGroup(child, 'SIGTERM');
  });

/** The type by the first bytes, because a wrong one makes the API refuse the whole request. */
const mediaType = ({ data, mime }: ImageInput): string => {
  const start = Buffer.from(data.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  return mime;
};

const inputLine = ({ prompt, images = [] }: Pick<AiRequest<unknown>, 'prompt' | 'images'>): string => {
  const pictures = images.flatMap((image) => [
    { type: 'text', text: `Picture ${image.key}:` },
    {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType(image),
        data: Buffer.from(image.data).toString('base64'),
      },
    },
  ]);
  const content = [...pictures, { type: 'text', text: prompt }];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })}\n`;
};
