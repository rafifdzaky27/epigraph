import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_SCHEMAS, aiJsonSchema } from '@epigraph/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { temporaryFolder } from '../epub/test-epub';
import { CodexCli } from './codex-cli';
import { CodexEngine } from './codex-engine';
import type { AiRequest } from './engine';

const program = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
const Answer = z.object({ text: z.string() });
const usage = { input_tokens: 900, cached_input_tokens: 400, output_tokens: 30 };
const answer = (text: string) => ({ type: 'agent_message', text });

let temp: ReturnType<typeof temporaryFolder>;
beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

const play = (scenario: object) =>
  writeFileSync(join(temp.folder, 'scenario.json'), JSON.stringify(scenario));
const seen = () => JSON.parse(readFileSync(join(temp.folder, 'seen.json'), 'utf8'));
const create = (bin = program) =>
  new CodexEngine(new CodexCli({ home: temp.folder, bin }), {
    models: { main: 'large', light: 'small' },
    holdsAt: 0.9,
  });
const request: AiRequest<z.infer<typeof Answer>> = {
  task: 'answer',
  subject: 'a question',
  system: 'Answer from the chapters "only".',
  prompt: 'Who holds the lamp?',
  schema: Answer,
  tier: 'main',
  timeoutMs: 5_000,
};

describe('texts by Codex', () => {
  it('gives the rules in place of its own instructions, asks for the schema and returns the answer', async () => {
    play({ items: [answer('{"text":"Tessa"}')], usage });
    const result = await create().run(request);
    expect(result).toMatchObject({
      ok: true,
      data: { text: 'Tessa' },
      usage: { inputTokens: 900, outputTokens: 30, cacheReadTokens: 400, model: 'large' },
    });
    const { system, schema, input, args, folder } = seen();
    expect(system).toBe(request.system);
    expect(schema).toEqual(aiJsonSchema(Answer));
    expect(input).toBe(request.prompt);
    expect(args).toEqual(expect.arrayContaining(['--ephemeral', 'read-only', 'large', 'medium']));
    expect(existsSync(folder)).toBe(false);
  });

  it('uses the small model for light work and says which picture is which', async () => {
    play({ items: [answer('{"text":"a lamp"}')], usage });
    const images = ['reference-1', 'picture-1'].map((key) => ({
      key,
      mime: 'image/jpeg' as const,
      data: Buffer.from(key),
    }));
    await create().run({ ...request, tier: 'light', images });
    const { input, args, files } = seen();
    expect(args).toContain('small');
    expect(files).toEqual(expect.arrayContaining(['picture-1', 'picture-2']));
    expect(input).toBe(
      `Attached picture 1 is reference-1.\nAttached picture 2 is picture-1.\n${request.prompt}`,
    );
  });

  it('asks once more when Codex used a tool, and never takes that answer', async () => {
    play({ items: [{ type: 'mcp_tool_call' }, answer('{"text":"Tessa"}')], usage });
    expect(await create().run(request)).toMatchObject({ ok: false, reason: 'bad_output' });
    const { args, runs } = seen();
    expect(runs).toBe(2);
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'code_mode_host', 'image_generation']) {
      expect(args[args.indexOf(feature) - 1]).toBe('--disable');
    }
  });

  it('names the reason of a failure and never the content', async () => {
    const engine = create();
    play({ items: [answer('{"words":"secret"}')], usage });
    const wrong = await engine.run(request);
    expect(wrong).toMatchObject({ ok: false, reason: 'bad_output' });
    expect(JSON.stringify(wrong)).not.toContain('secret');

    play({ message: 'Not logged in' });
    expect(await engine.run(request)).toMatchObject({ ok: false, reason: 'login_required' });
    expect(engine.status().state).toBe('login_required');

    const resetsAt = Math.floor(Date.now() / 1000) + 3_600;
    const primary = { usedPercent: 100, windowDurationMins: 300, resetsAt };
    play({ message: 'You have hit your usage limit', limits: { primary, secondary: null } });
    expect(await engine.run(request)).toMatchObject({
      ok: false,
      reason: 'usage_limit',
      resetsAt: new Date(resetsAt * 1000).toISOString(),
    });
    expect(engine.status()).toMatchObject({ state: 'usage_limit', windows: [{ name: 'session', used: 1 }] });

    play({ message: 'The stream broke' });
    expect(await engine.run(request)).toMatchObject({ ok: false, reason: 'temporary' });
    expect(await create('/no/such/program').run(request)).toMatchObject({ ok: false, reason: 'temporary' });
  });

  it('stops when the time is over or the job ends', async () => {
    play({ hang: true });
    expect(await create().run({ ...request, timeoutMs: 300 })).toMatchObject({ reason: 'timed_out' });
    const signal = AbortSignal.timeout(200);
    expect(await create().run({ ...request, signal })).toMatchObject({ reason: 'cancelled' });
  });
});

describe('the answers that tasks ask for', () => {
  // Services differ in how they treat a field that may be missing, so there is none: such a field is nullable.
  it.each(Object.entries(AI_SCHEMAS))('needs every field of %s', (_, schema) => {
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      if ('properties' in node && 'required' in node) {
        expect([...(node.required as string[])].sort()).toEqual(
          Object.keys(node.properties as object).sort(),
        );
        expect(node).toMatchObject({ additionalProperties: false });
      }
      Object.values(node).forEach(visit);
    };
    visit(aiJsonSchema(schema));
  });
});
