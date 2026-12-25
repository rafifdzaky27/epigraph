import { z } from 'zod';
import type { Config } from '../config';

const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const TIMEOUT_MS = 90_000;

const Answer = z.object({
  success: z.boolean(),
  result: z.object({ image: z.string() }).nullish().catch(null),
  errors: z.array(z.object({ code: z.number().nullish().catch(null) })).catch([]),
});

/** Workers AI: "you have used up your daily free allocation". */
const DAILY_LIMIT = 4006;

export type Generated = { ok: true; data: Buffer } | { ok: false; reason: 'quota' | 'failed' };

/** Asks Cloudflare Workers AI for one picture. References are JPEG files of at most 512 pixels. */
export const generatePicture = async (
  { accountId, token }: NonNullable<Config['pictures']['cloudflare']>,
  request: { prompt: string; width: number; height: number; seed: number; references: Uint8Array[] },
  signal?: AbortSignal,
): Promise<Generated> => {
  const form = new FormData();
  form.set('prompt', request.prompt);
  form.set('width', String(request.width));
  form.set('height', String(request.height));
  form.set('seed', String(request.seed));
  request.references.forEach((data, index) => {
    form.set(
      `input_image_${index}`,
      new Blob([new Uint8Array(data)], { type: 'image/jpeg' }),
      `${index}.jpg`,
    );
  });
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${MODEL}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
    );
    const answer = Answer.parse(await response.json());
    if (answer.success && answer.result)
      return { ok: true, data: Buffer.from(answer.result.image, 'base64') };
    const quota = answer.errors.some((error) => error.code === DAILY_LIMIT);
    return { ok: false, reason: quota ? 'quota' : 'failed' };
  } catch {
    signal?.throwIfAborted();
    return { ok: false, reason: 'failed' };
  }
};
