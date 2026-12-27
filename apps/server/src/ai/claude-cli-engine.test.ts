import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ClaudeCliEngine } from './claude-cli-engine';
import { readUsage } from './claude-cli-events';
import type { AiRequest } from './engine';

const SECRET = 'the lamp keeper wept';
const init = { type: 'system', subtype: 'init', tools: ['StructuredOutput'], mcp_servers: [] };
const success = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  stop_reason: 'end_turn',
  structured_output: { answer: 'yes' },
  usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 3 },
};
/** How a failed login or a reached limit ends: "success" with is_error, and the reason only as text. */
const failed = (more: object = {}) => ({
  ...success,
  is_error: true,
  result: SECRET,
  structured_output: undefined,
  ...more,
});
const apiError = (error: string) => ({
  type: 'assistant',
  error,
  message: { content: [{ type: 'text', text: SECRET }] },
});
const resetsAt = Math.floor(Date.now() / 1000) + 3600;
const reset = new Date(resetsAt * 1000).toISOString();
const limits = (status: string, info: object = {}) => ({
  type: 'rate_limit_event',
  rate_limit_info: {
    status,
    rateLimitType: 'five_hour',
    resetsAt,
    unifiedWindows: {
      five_hour: { status, utilization: 0.42, resetsAt },
      seven_day: { status: 'allowed', utilization: 0.1, resetsAt },
      seven_day_opus: { status: 'allowed' },
    },
    ...info,
  },
});

describe('ClaudeCliEngine', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'epigraph-test-'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  });

  const request: AiRequest<{ answer: string }> = {
    task: 'answer',
    subject: 'not sent',
    system: 'Rules',
    prompt: 'Question',
    schema: z.object({ answer: z.string() }),
    tier: 'main',
    timeoutMs: 20_000,
  };
  const play = (scenario: { lines: (object | string)[]; [option: string]: unknown }) =>
    writeFileSync(join(folder, 'scenario.json'), JSON.stringify(scenario));
  const seen = () => JSON.parse(readFileSync(join(folder, 'seen.json'), 'utf8'));
  const create = (options: { bin?: string } = {}) =>
    new ClaudeCliEngine({
      configDir: folder,
      models: { main: 'big', light: 'small' },
      bin: join(import.meta.dirname, 'fake-claude.mjs'),
      killAfterMs: 300,
      ...options,
    });
  const started = () => vi.waitFor(() => expect(existsSync(join(folder, 'seen.json'))).toBe(true), 10_000);

  it('asks how much of the limits is used without asking the model anything', async () => {
    const result = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      'Current session: 94% used · 4h 25m of 5h · resets Dec 26, 4:20am (UTC)',
      'Current week (all models): 85% used · resets Jan 2, 4pm (UTC)',
      'Current week (Opus): 12% used',
    ].join('\n');
    const at = Date.parse('2026-12-26T03:45:00.000Z');
    expect(readUsage(JSON.stringify({ result }), at)).toEqual([
      { name: 'session', used: 0.94, resetsAt: '2026-12-26T04:20:00.000Z' },
      { name: 'week', used: 0.85, resetsAt: '2027-01-02T16:00:00.000Z' },
    ]);
    const unused = JSON.stringify({ result: 'Current session: 0% used' });
    expect(readUsage(unused, at)).toEqual([{ name: 'session', used: 0, resetsAt: null }]);
    const timeOnly = JSON.stringify({ result: 'Current session: 5% used · resets 1am (UTC)' });
    expect(readUsage(timeOnly, at)).toMatchObject([{ resetsAt: '2026-12-27T01:00:00.000Z' }]);

    vi.stubEnv('ANTHROPIC_API_KEY', 'must not be passed on');
    play({ lines: [{ type: 'result', result: 'Current session: 7% used' }] });
    const engine = create();
    expect(await engine.checkLimits()).toBe(true);
    expect(engine.status()).toMatchObject({ state: 'ok', windows: [{ name: 'session', used: 0.07 }] });
    expect(seen()).toMatchObject({ input: '', env: { TZ: 'UTC', CLAUDE_CONFIG_DIR: folder } });
    expect(seen().args.slice(0, 2)).toEqual(['-p', '/usage']);
    expect(seen().env).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('keeps the last known limits when the answer about them cannot be read', async () => {
    const engine = create();
    play({ lines: [{ type: 'result', result: 'Current session: 7% used' }] });
    await engine.checkLimits();
    for (const line of ['not JSON', { type: 'result', result: 'Something new' }]) {
      play({ lines: [line] });
      expect(await engine.checkLimits()).toBe(false);
    }
    expect(await create({ bin: join(folder, 'missing') }).checkLimits()).toBe(false);
    expect(engine.status().windows).toMatchObject([{ used: 0.07 }]);
  });

  it('sends the prompt on stdin, with no tools and nothing from the environment', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'must not be passed on');
    // Longer than a pipe holds, and stderr is filled at the same time.
    const prompt = `Ä\u2028${'long chapter '.repeat(50_000)}`;
    play({ lines: [init, success], stderrBytes: 300_000 });
    const result = await create().run({ ...request, prompt });
    expect(result).toMatchObject({
      ok: true,
      data: { answer: 'yes' },
      usage: { inputTokens: 17, outputTokens: 3 },
    });
    const { args, env, input, cwd, files } = seen();
    expect(JSON.parse(input).message.content).toEqual([{ type: 'text', text: prompt }]);
    expect(args.join(' ')).not.toContain('long chapter');
    for (const [flag, value] of [
      ['--tools', ''],
      ['--setting-sources', ''],
      ['--permission-prompts', 'none'],
      ['--system-prompt', 'Rules'],
      ['--model', 'big'],
    ] as const) {
      expect(args[args.indexOf(flag) + 1], flag).toBe(value);
    }
    expect(args).toEqual(
      expect.arrayContaining([
        '-p',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--disable-slash-commands',
      ]),
    );
    expect(JSON.parse(args[args.indexOf('--json-schema') + 1])).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['answer'],
    });
    expect(
      Object.keys(env)
        .filter((name) => !['PWD', 'SHLVL', '_', 'OLDPWD'].includes(name))
        .sort(),
    ).toEqual([
      'CLAUDE_CODE_DISABLE_ARTIFACT',
      'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
      'CLAUDE_CODE_DISABLE_CLAUDE_MDS',
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
      'CLAUDE_CODE_MAX_RETRIES',
      'CLAUDE_CONFIG_DIR',
      'DISABLE_UPDATES',
      'HOME',
      'LANG',
      'PATH',
    ]);
    expect(files).toEqual([]);
    await vi.waitFor(() => expect(existsSync(cwd)).toBe(false));
  });

  it('names pictures and finds their type in the first bytes', async () => {
    play({ lines: [init, success] });
    const png = Buffer.from('\x89PNG\r\n\x1a\n....', 'latin1');
    await create().run({
      ...request,
      tier: 'light',
      images: [{ key: 'picture-1', mime: 'image/jpeg', data: png }],
    });
    const { args, input } = seen();
    expect(args[args.indexOf('--model') + 1]).toBe('small');
    expect(JSON.parse(input).message.content).toEqual([
      { type: 'text', text: 'Picture picture-1:' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } },
      { type: 'text', text: 'Question' },
    ]);
  });

  it('ignores broken lines, unknown events and an error the CLI recovered from', async () => {
    play({
      lines: ['not json\n', '[]\n', { type: 'new_thing' }, apiError('overloaded'), success, init],
    });
    expect(await create().run(request)).toMatchObject({ ok: true });
  });

  it('keeps U+2028 inside a line', async () => {
    play({ lines: [init, { ...success, structured_output: { answer: 'a\u2028b' } }] });
    expect(await create().run(request)).toMatchObject({ ok: true, data: { answer: 'a\u2028b' } });
  });

  // Every row of the failure table, and the edges around them.
  it.each<[string, (object | string)[], string]>([
    ['plan limit', [init, limits('rejected'), apiError('rate_limit'), failed()], 'usage_limit'],
    ['plan limit by status', [init, limits('rejected'), failed({ api_error_status: 429 })], 'usage_limit'],
    [
      'limit reported after the result',
      [init, apiError('rate_limit'), failed(), limits('rejected')],
      'usage_limit',
    ],
    [
      'limit under another error code',
      [init, limits('rejected'), apiError('something_new'), failed({ api_error_status: 429 })],
      'usage_limit',
    ],
    ['limit without any error code', [init, limits('rejected'), failed()], 'usage_limit'],
    ['limit without a result line', [init, limits('rejected')], 'usage_limit'],
    ['limit with a new status', [init, limits('blocked'), apiError('rate_limit'), failed()], 'usage_limit'],
    [
      'reset only in the windows',
      [init, limits('rejected', { resetsAt: 'soon' }), apiError('rate_limit'), failed()],
      'usage_limit',
    ],
    [
      'reset in milliseconds',
      [init, limits('rejected', { resetsAt: resetsAt * 1000 }), apiError('rate_limit'), failed()],
      'usage_limit',
    ],
    ['short throttle', [init, limits('allowed'), apiError('rate_limit'), failed()], 'temporary'],
    ['login expired', [init, apiError('authentication_failed'), failed()], 'login_required'],
    ['login refused by status', [init, failed({ api_error_status: 401 })], 'login_required'],
    ['login is being refreshed', [init, apiError('server_error'), failed()], 'temporary'],
    ['organization blocked', [init, apiError('oauth_org_not_allowed'), failed()], 'access_denied'],
    ['account on hold', [init, apiError('account_on_hold'), failed()], 'access_denied'],
    ['billing', [init, apiError('billing_error'), failed()], 'access_denied'],
    ['overload', [init, apiError('overloaded'), failed()], 'temporary'],
    ['server error by status', [init, failed({ api_error_status: 529 })], 'temporary'],
    ['unknown error code', [init, apiError('something_new'), failed()], 'temporary'],
    ['no result line', [init], 'temporary'],
    ['refusal', [init, { ...success, stop_reason: 'refusal' }], 'refused'],
    ['no valid output', [init, failed({ subtype: 'error_max_structured_output_retries' })], 'bad_output'],
    ['output missing', [init, { ...success, structured_output: undefined }], 'bad_output'],
    ['output of another shape', [init, { ...success, structured_output: { answer: 1 } }], 'bad_output'],
    ['prompt rejected', [init, apiError('invalid_request'), failed()], 'bad_request'],
    ['model unknown', [init, apiError('model_not_found'), failed()], 'bad_request'],
    ['answer too long', [init, apiError('max_output_tokens'), failed()], 'bad_request'],
    ['too large by status', [init, failed({ api_error_status: 413 })], 'bad_request'],
    ['search tool on', [{ ...init, tools: ['StructuredOutput', 'WebSearch'] }, success], 'bad_request'],
    ['MCP server on', [{ ...init, mcp_servers: [{ name: 'x' }] }, success], 'bad_request'],
    ['tools not listed', [success], 'bad_request'],
  ])('%s', async (_name, lines, reason) => {
    play({ lines, exitCode: reason === 'refused' ? 0 : 1 });
    const result = await create().run(request);
    expect(result).toMatchObject({ ok: false, reason, resetsAt: reason === 'usage_limit' ? reset : null });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('takes a rate limit without any report for the limit of the plan', async () => {
    play({ lines: [init, apiError('rate_limit'), failed()] });
    expect(await create().run(request)).toMatchObject({ reason: 'usage_limit', resetsAt: null });
  });

  it('ignores a reset that cannot be right', async () => {
    const wrong = { resetsAt: 9e15, unifiedWindows: { five_hour: { utilization: 1, resetsAt: 9e15 } } };
    play({ lines: [init, limits('rejected', wrong), apiError('rate_limit'), failed()] });
    const engine = create();
    expect(await engine.run(request)).toMatchObject({ reason: 'usage_limit', resetsAt: null });
    expect(engine.status().windows).toEqual([{ name: 'session', used: 1, resetsAt: null }]);
  });

  it('says that the limit was reached when the program hangs after it', async () => {
    play({ lines: [init, limits('rejected')], hang: true });
    const result = await create().run({ ...request, timeoutMs: 1_500 });
    expect(result).toMatchObject({ reason: 'usage_limit', resetsAt: reset });
  });

  it('stops an output without line breaks before it fills the memory', async () => {
    play({ lines: [init], endlessLine: true, hang: true });
    const before = process.memoryUsage().rss;
    expect(await create().run(request)).toMatchObject({ ok: false, reason: 'bad_output' });
    expect(process.memoryUsage().rss - before).toBeLessThan(200_000_000);
  });

  it('stops a run that offers a tool, without waiting for it', async () => {
    play({ lines: [{ ...init, tools: ['WebSearch'] }], hang: true });
    expect(await create().run(request)).toMatchObject({ ok: false, reason: 'bad_request' });
    expect(existsSync(join(folder, 'sigterm.json'))).toBe(true);
  });

  it('times out, and kills a process that ignores SIGTERM', async () => {
    play({ lines: [init], hang: true, ignoreSigterm: true });
    const result = await create().run({ ...request, timeoutMs: 1_500 });
    expect(result).toMatchObject({ ok: false, reason: 'timed_out' });
    expect(existsSync(join(folder, 'sigterm.json'))).toBe(true);
    expect(() => process.kill(seen().pid, 0)).toThrow();
  });

  it('cancels a running process and does not start a cancelled one', async () => {
    play({ lines: [init], hang: true });
    const controller = new AbortController();
    const running = create().run({ ...request, signal: controller.signal });
    await started();
    controller.abort();
    expect(await running).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(() => process.kill(seen().pid, 0)).toThrow();

    rmSync(join(folder, 'seen.json'));
    expect(await create().run({ ...request, signal: controller.signal })).toMatchObject({
      reason: 'cancelled',
    });
    expect(existsSync(join(folder, 'seen.json'))).toBe(false);
  });

  it('ends what the program started, after a cancel and after an answer', async () => {
    const helper = () => JSON.parse(readFileSync(join(folder, 'helper.json'), 'utf8'));
    const gone = () => vi.waitFor(() => expect(() => process.kill(helper(), 0)).toThrow());
    play({ lines: [init], helper: true, hang: true });
    const controller = new AbortController();
    const running = create().run({ ...request, signal: controller.signal });
    await vi.waitFor(() => expect(existsSync(join(folder, 'helper.json'))).toBe(true), 10_000);
    controller.abort();
    expect(await running).toMatchObject({ reason: 'cancelled' });
    await gone();

    play({ lines: [init, success], helper: true });
    expect(await create().run(request)).toMatchObject({ ok: true });
    await gone();
  });

  it('uses a result although the process does not end, and ends it with the server', async () => {
    const known = process.listeners('exit');
    play({ lines: [init, success], hang: true });
    expect(await create().run(request)).toMatchObject({ ok: true });
    const { pid } = seen();
    const onExit = process.listeners('exit').filter((listener) => !known.includes(listener));
    expect(onExit).toHaveLength(1);
    onExit[0]?.(0);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });

  it('survives a process that does not read its input', async () => {
    play({ lines: [init, apiError('authentication_failed'), failed()], readInput: false });
    const result = await create().run({ ...request, prompt: 'x'.repeat(2_000_000) });
    expect(result).toMatchObject({ ok: false, reason: 'login_required' });
  });

  it('refuses what does not fit, and reports a missing program', async () => {
    expect(await create().run({ ...request, system: 'x'.repeat(130_000) })).toMatchObject({
      reason: 'bad_request',
    });
    expect(await create().run({ ...request, prompt: 'x'.repeat(10_000_001) })).toMatchObject({
      reason: 'bad_request',
    });
    const missing = create({ bin: '/nonexistent/claude' });
    expect(await missing.run(request)).toMatchObject({ ok: false, reason: 'temporary' });
    expect(missing.status().state).toBe('unavailable');
  });

  it('remembers limits and the end of the login', async () => {
    const engine = create();
    expect(engine.status()).toMatchObject({ state: 'ok', windows: [] });
    play({ lines: [init, limits('allowed'), { ...success, credential_expires_at: '2027-01-02T03:04:05Z' }] });
    await engine.run(request);
    expect(engine.status()).toEqual({
      state: 'ok',
      resetsAt: null,
      loginChangedAt: null,
      loginExpiresAt: '2027-01-02T03:04:05.000Z',
      windows: [
        { name: 'session', used: 0.42, resetsAt: reset },
        { name: 'week', used: 0.1, resetsAt: reset },
        { name: 'other', used: 0, resetsAt: null },
      ],
    });
    play({ lines: [init, limits('rejected'), apiError('rate_limit'), failed()] });
    await engine.run(request);
    expect(engine.status()).toMatchObject({ state: 'usage_limit', resetsAt: reset });
    vi.useFakeTimers({ now: resetsAt * 1000 + 1, toFake: ['Date'] });
    expect(engine.status()).toMatchObject({ state: 'ok', resetsAt: null });
    vi.useRealTimers();
  });

  it('asks when the login ends, and keeps the last answer', async () => {
    const engine = create();
    const lines = [{ type: 'result', result: 'Current session: 7% used' }];
    play({ lines, login: { email: 'reader@localhost', loginExpiresAt: '2027-01-02T03:04:05Z' } });
    await engine.checkLimits();
    expect(engine.status()).toMatchObject({ loginExpiresAt: '2027-01-02T03:04:05.000Z' });
    expect(JSON.stringify(engine.status())).not.toContain('reader');
    for (const login of [undefined, { loggedIn: false }, { loginExpiresAt: 'soon' }]) {
      play({ lines, login });
      expect(await engine.checkLimits()).toBe(true);
    }
    expect(engine.status().loginExpiresAt).toBe('2027-01-02T03:04:05.000Z');
    // Also when the limits cannot be read.
    play({ lines: ['not JSON'], login: { loginExpiresAt: '2027-02-02T03:04:05Z' } });
    expect(await engine.checkLimits()).toBe(false);
    expect(engine.status().loginExpiresAt).toBe('2027-02-02T03:04:05.000Z');
  });

  it('notices that somebody signed in again', async () => {
    const engine = create();
    play({ lines: [init, apiError('authentication_failed'), failed()] });
    await engine.run(request);
    expect(engine.status().state).toBe('login_required');
    writeFileSync(join(folder, '.credentials.json'), '');
    expect(engine.status().state).toBe('ok');
    expect(Date.parse(engine.status().loginChangedAt ?? '')).toBeGreaterThan(Date.now() - 60_000);
  });
});
