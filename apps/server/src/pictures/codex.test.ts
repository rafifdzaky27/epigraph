import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodexCli } from '../ai/index';
import { temporaryFolder } from '../epub/test-epub';
import { CodexPainter } from './codex';
import { accountHeldUntil } from './painter';

const bin = fileURLToPath(new URL('../ai/fake-codex.mjs', import.meta.url));
let temp: ReturnType<typeof temporaryFolder>;

beforeEach(() => {
  temp = temporaryFolder();
});
afterEach(() => temp.remove());

const play = (scenario: object) =>
  writeFileSync(join(temp.folder, 'scenario.json'), JSON.stringify(scenario));
const create = (options: { bin?: string; timeoutMs?: number } = {}) => {
  const { bin: program = bin, ...rest } = options;
  return new CodexPainter(new CodexCli({ home: temp.folder, bin: program }), { model: 'small', ...rest });
};
const picture = async (width: number, height: number) =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#335' } })
      .png()
      .toBuffer()
  ).toString('base64');
const seen = () => JSON.parse(readFileSync(join(temp.folder, 'seen.json'), 'utf8'));
const never = new AbortController().signal;
const wide = { prompt: 'A harbour at dusk', width: 1344, height: 768, references: [], seed: 1 };

const inHours = (hours: number) => Math.floor(Date.now() / 1000) + hours * 3600;
const limits = (session: number, week = 5) => ({
  primary: { usedPercent: session, windowDurationMins: 300, resetsAt: inHours(3) },
  secondary: { usedPercent: week, windowDurationMins: 10_080, resetsAt: inHours(100) },
});

describe('drawing with Codex', () => {
  it('sends the prompt and the portraits, takes the picture and leaves nothing behind', async () => {
    play({ picture: await picture(1536, 1024) });
    const answer = await create().draw(
      { ...wide, references: [Buffer.from('first'), Buffer.from('second')] },
      never,
    );
    expect(answer.ok && (await sharp(answer.data).metadata())).toMatchObject({ width: 1536, format: 'webp' });
    const { input, files, folder, args } = seen();
    expect(files).toEqual(['reference-1.jpg', 'reference-2.jpg']);
    expect(input).toContain(`${folder}/reference-1.jpg, ${folder}/reference-2.jpg`);
    expect(input).toContain('Landscape picture, 16:9. A harbour at dusk');
    expect(args).toEqual(expect.arrayContaining(['--ephemeral', 'read-only', 'small']));
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(join(temp.folder, 'generated_images', 'thread-1'))).toBe(false);
  });

  it('gives Codex no terminal and nothing of the environment', async () => {
    process.env.OPENAI_API_KEY = 'must stay here';
    try {
      play({ picture: await picture(1536, 1024) });
      await create().draw(wide, never);
    } finally {
      delete process.env.OPENAI_API_KEY;
    }
    const { env, args } = seen();
    expect(
      Object.keys(env)
        .filter((name) => !name.startsWith('__'))
        .sort(),
    ).toEqual(['CODEX_HOME', 'HOME', 'LANG', 'PATH']);
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks']) {
      expect(args[args.indexOf(feature) - 1]).toBe('--disable');
    }
  });

  it('refuses a picture of the wrong shape and a damaged one', async () => {
    play({ picture: await picture(1024, 1024) });
    expect(await create().draw(wide, never)).toEqual({ ok: false, reason: 'failed' });
    play({ picture: Buffer.from('no picture').toString('base64') });
    expect(await create().draw(wide, never)).toEqual({ ok: false, reason: 'failed' });
  });

  it('notices a missing login, a missing program and a reached limit', async () => {
    const painter = create();
    play({ stderr: 'Error: Not logged in. Run `codex login`' });
    expect(await painter.draw(wide, never)).toEqual({ ok: false, reason: 'quota' });
    expect(painter.account().state).toBe('login_required');

    play({ message: "You've hit your usage limit.", limits: limits(100) });
    expect(await painter.draw(wide, never)).toEqual({ ok: false, reason: 'quota' });
    expect(painter.account()).toMatchObject({ state: 'usage_limit', resetsAt: expect.any(String) });
    expect(accountHeldUntil(painter.account(), 0.8)).toBe(painter.account().windows[0]?.resetsAt);

    const missing = create({ bin: join(temp.folder, 'missing') });
    expect(await missing.draw(wide, never)).toEqual({ ok: false, reason: 'quota' });
    expect(missing.account().state).toBe('unavailable');
  });

  it('ends a run that takes too long, and one that is not wanted any more', async () => {
    play({ hang: true });
    expect(await create({ timeoutMs: 300 }).draw(wide, never)).toEqual({ ok: false, reason: 'failed' });
    await expect(create().draw(wide, AbortSignal.timeout(300))).rejects.toThrow();
  });
});

describe('the limits of Codex', () => {
  it('reads both windows, and asks again only after a while', async () => {
    play({ limits: limits(16, 3) });
    const painter = create();
    expect(await painter.refresh(60_000)).toBe(true);
    expect(painter.account()).toMatchObject({
      state: 'ok',
      windows: [
        { name: 'session', used: 0.16 },
        { name: 'week', used: 0.03 },
      ],
    });
    expect(await painter.refresh(60_000)).toBe(false);
  });

  it('waits from the given share on, until the window that is full resets', async () => {
    play({ limits: limits(85) });
    const painter = create();
    await painter.refresh(0);
    expect(accountHeldUntil(painter.account(), 0.8)).toBe(painter.account().windows[0]?.resetsAt);
    expect(accountHeldUntil(painter.account(), 0.97)).toBeNull();
  });

  it('comes back after a login', async () => {
    play({ error: { message: 'codex account authentication required to read rate limits' } });
    const painter = create();
    await painter.refresh(0);
    expect(painter.account().state).toBe('login_required');
    expect(accountHeldUntil(painter.account(), 0.8)).not.toBeNull();
    play({ limits: limits(1) });
    await painter.refresh(0);
    expect(accountHeldUntil(painter.account(), 0.8)).toBeNull();
  });
});
