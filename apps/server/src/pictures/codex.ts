import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PainterAccount } from '@epigraph/shared';
import sharp from 'sharp';
import { z } from 'zod';
import { type CodexCli, execArgs, jsonLines } from '../ai/index';
import type { Drawing, DrawingRequest, Painter } from './painter';

export interface CodexPainterOptions {
  /** Only passes the order on to the image tool, so a small model is enough. */
  model: string;
  timeoutMs?: number;
}

const DRAW_TIMEOUT_MS = 200_000;

const Event = z.object({
  type: z.string(),
  thread_id: z
    .string()
    .regex(/^[\w-]+$/)
    .optional(),
  message: z.string().optional(),
  error: z.object({ message: z.string().optional() }).nullish(),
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
  private readonly cli: CodexCli;
  private readonly options: Required<CodexPainterOptions>;

  constructor(cli: CodexCli, options: CodexPainterOptions) {
    this.cli = cli;
    this.options = { timeoutMs: DRAW_TIMEOUT_MS, ...options };
  }

  account(): PainterAccount {
    return this.cli.account;
  }

  refresh(olderThanMs: number): Promise<boolean> {
    return this.cli.refresh(olderThanMs);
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
      const args = [...execArgs(model, 'low', folder), '-'];
      const run = { args, cwd: folder, input: order, timeoutMs, signal };
      const { output, errors, isMissing } = await this.cli.run(run);
      signal.throwIfAborted();
      if (isMissing) return { ok: false, reason: 'quota' };
      const events = jsonLines(output).flatMap((line) => Event.safeParse(line).data ?? []);
      const thread = events.find(({ thread_id }) => thread_id)?.thread_id;
      if (thread) made = join(this.cli.home, 'generated_images', thread);
      const picture = made && (await newestPicture(made));
      if (picture) {
        this.cli.worked();
        const data = await inShape(picture, isWide(request));
        if (!data) console.warn('Codex drew a picture that is damaged or has the wrong shape');
        return data ? { ok: true, data } : { ok: false, reason: 'failed' };
      }
      const said = [errors, ...events.flatMap(({ message, error }) => [message, error?.message])].join('\n');
      const reason = (await this.cli.learn(said)) ? 'quota' : 'failed';
      console.warn(`Codex drew nothing (${reason}): ${said.trim().slice(-300) || 'no message'}`);
      return { ok: false, reason };
    } finally {
      await rm(folder, { recursive: true, force: true });
      if (made) await rm(made, { recursive: true, force: true });
    }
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
