import { DRAWINGS_WAIT_FROM, type PainterAccount, type Timestamp } from '@epigraph/shared';
import type { Services } from '../services';
import { generatePicture } from './workers-ai';

export interface DrawingRequest {
  prompt: string;
  width: number;
  height: number;
  /** JPEG files. The prompt calls them reference 1, reference 2 and so on. */
  references: Uint8Array[];
}

export type Drawing =
  | { ok: true; data: Buffer }
  /** `quota`: nothing can be drawn for a while. `failed`: another try may work. */
  | { ok: false; reason: 'quota' | 'failed' };

/** A service that draws pictures. */
export interface Painter {
  readonly name: 'cloudflare' | 'codex';
  /** For the reader. */
  readonly title: string;
  /** Shows somebody from a portrait again in a scene. Without this, only the words tell how people look. */
  readonly drawsFromPortraits: boolean;
  /**
   * Limits and login of the account that draws, as last seen. Null when the service tells nothing: then the app
   * counts its own requests in `picture_uses`.
   */
  account(): PainterAccount | null;
  /** Asks for the limits when the last answer is older than this. True when they were asked. */
  refresh(olderThanMs: number): Promise<boolean>;
  draw(request: DrawingRequest & { seed: number }, signal: AbortSignal): Promise<Drawing>;
}

/** The service that draws here, or null when none is set up. */
export const painterOf = ({ painter, config }: Pick<Services, 'painter' | 'config'>): Painter | null => {
  if (painter) return painter;
  const { cloudflare } = config.pictures;
  return (
    cloudflare && {
      name: 'cloudflare',
      title: 'Cloudflare',
      drawsFromPortraits: false,
      account: () => null,
      refresh: async () => false,
      draw: (request, signal) => generatePicture(cloudflare, request, signal),
    }
  );
};

/** The share of the limits of its account that drawings may use when nobody waits for them. */
export const drawsUntil = ({ config }: Pick<Services, 'config'>): number =>
  config.ai.codex?.drawsUntil ?? DRAWINGS_WAIT_FROM;

const MINUTE = 60_000;
/** For a login that is missing. Asking costs nothing. */
const TRY_AGAIN_MS = 15 * MINUTE;

/** Pictures that the reader asks for. The last part is kept, because one picture can take more than one percent. */
export const SHARE_FOR_READER = 0.97;

/** Until when an account is not asked for pictures, or null when it may be asked now. A session can have less. */
export const accountHeldUntil = (
  account: PainterAccount,
  share: number,
  session = share,
): Timestamp | null => {
  const isAhead = (time: Timestamp | null) => time !== null && Date.parse(time) > Date.now();
  const soon = new Date(Date.now() + TRY_AGAIN_MS).toISOString();
  if (account.state === 'login_required' || account.state === 'unavailable') return soon;
  const full = account.windows
    .filter(({ name, used, resetsAt }) => used >= (name === 'session' ? session : share) && isAhead(resetsAt))
    .flatMap(({ resetsAt }) => resetsAt ?? [])
    .sort()
    .at(-1);
  if (full) return full;
  if (account.state !== 'usage_limit') return null;
  return isAhead(account.resetsAt) ? account.resetsAt : null;
};
