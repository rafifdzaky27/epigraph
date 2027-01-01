import { type Id, now } from '@epigraph/shared';
import { z } from 'zod';
import { visibleRow } from '../db/visible';
import { JobError } from '../jobs/index';
import type { Services } from '../services';
import { checkPictures, FINALISTS, FIRST_LOOK, screenPictures, USABLE_FIT, type Verdict } from './check';
import { download } from './download';
import { createRanking } from './named';
import { distance, type Prepared, preparePicture } from './prepare';
import { storePrepared } from './store';
import { chaptersOf, requireTicked, type Subject } from './subject';

const TIMEOUT_MS = 25_000;
/** Search engines block a client that asks quickly. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_STORED = 60;
const PARALLEL_DOWNLOADS = 4;
const MIN_SIDE = 200;
export const SAME_PICTURE = 6;

/** One result of an image search. */
const Hit = z.object({
  page: z.string(),
  image: z.string(),
  thumbnail: z.string().nullable(),
  title: z.string().nullable(),
  artist: z.string().nullable(),
});
export type Hit = z.infer<typeof Hit>;

const text = z.string().nullish().catch(null);
const Answer = z.object({
  results: z.array(
    z
      .object({ url: text, img_src: text, thumbnail_src: text, title: text, author: text, engine: text })
      .catch({}),
  ),
  unresponsive_engines: z.array(z.unknown()).catch([]),
});

/** Some engines leave out the protocol. Anything that is not a web address is dropped. */
const webAddress = (value: string | null | undefined): string | null => {
  const address = value?.startsWith('//') ? `https:${value}` : value;
  if (!address || !URL.canParse(address)) return null;
  const url = new URL(address);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
};

/**
 * The artist as the engine gives it, or from a title like "Lighthouse by Name on DeviantArt". On Pinterest the
 * "author" is whoever saved the picture, and wrong credit is worse than none.
 */
const artistOf = (
  { author, engine }: { author?: string | null; engine?: string | null },
  title: string | null | undefined,
): string | null => {
  const maker = engine === 'pinterest' ? null : author?.trim();
  // The last "by" names the artist. An earlier one belongs to the title.
  const named =
    // ArtStation: "handle (Full Name)".
    /^\S+ \((.+ .+)\)$/.exec(maker ?? '')?.[1] ||
    maker ||
    /.*\bby ([^|]{2,60}?) on (?:DeviantArt|ArtStation)\b/is.exec(title ?? '')?.[1];
  return named?.trim().slice(0, 200) || null;
};

/** After a blocked search, for work that nobody waits for. */
export const BLOCKED_MS = 30 * 60_000;

let lastSearch = 0;

const askSearxng = async (
  { searxngUrl: address, searchGapMs }: { searxngUrl: string; searchGapMs: number },
  query: string,
  { check, signal }: { check: () => void; signal?: AbortSignal },
): Promise<Hit[]> => {
  const wait = lastSearch + searchGapMs - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  check();
  lastSearch = Date.now();
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const url = new URL('search', address.endsWith('/') ? address : `${address}/`);
  url.search = new URLSearchParams({
    q: query,
    categories: 'images',
    format: 'json',
    safesearch: '1',
  }).toString();
  let answer: z.infer<typeof Answer>;
  try {
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error(`Status ${response.status}`);
    answer = Answer.parse(await response.json());
  } catch {
    throw new JobError('search_blocked', { retry: true });
  }
  const hits = answer.results.flatMap((result): Hit[] => {
    const page = webAddress(result.url);
    const image = webAddress(result.img_src) ?? webAddress(result.thumbnail_src);
    if (!page || !image) return [];
    return [
      {
        page,
        image,
        thumbnail: webAddress(result.thumbnail_src),
        title: result.title ?? null,
        artist: artistOf(result, result.title),
      },
    ];
  });
  // One blocked engine is normal and the others are enough. Nothing at all is not an answer.
  if (hits.length === 0 && answer.unresponsive_engines.length > 0) {
    throw new JobError('search_blocked', { retry: true });
  }
  return hits.slice(0, MAX_STORED);
};

/**
 * Results of an earlier search for the same words, or new ones. Throws search_blocked. `check` runs directly
 * before the words are sent and stops the search when it throws.
 */
export const searchWeb = async (
  { config, db }: Services,
  query: string,
  { fresh, ...options }: { fresh: boolean; check: () => void; signal?: AbortSignal },
): Promise<Hit[]> => {
  const { searxngUrl, searchGapMs } = config.pictures;
  if (!searxngUrl) throw new JobError('search_blocked');
  const key = query.toLowerCase();
  const stored = db
    .prepare<[string, string], string>(
      'SELECT results FROM picture_searches WHERE query = ? AND fetched_at > ?',
    )
    .pluck()
    .get(key, new Date(Date.now() - KEEP_MS).toISOString());
  if (stored && !fresh) return z.array(Hit).parse(JSON.parse(stored));
  const hits = await askSearxng({ searxngUrl, searchGapMs }, query, options);
  if (hits.length > 0) {
    db.prepare(
      `INSERT INTO picture_searches (query, results, fetched_at) VALUES (?, ?, ?)
       ON CONFLICT DO UPDATE SET results = excluded.results, fetched_at = excluded.fetched_at`,
    ).run(key, JSON.stringify(hits), now());
  }
  return hits;
};

export interface FoundPicture extends Verdict {
  picture: Prepared;
  /** Where the picture itself lies, and what the search calls it. */
  address: string;
  title: string | null;
  artist: string | null;
  sourceName: string;
  sourceUrl: string;
}

export const loadHit = async (
  hit: Hit,
  signal?: AbortSignal,
): Promise<{ hit: Hit; picture: Prepared } | null> => {
  // Many sites refuse the large file to strangers, but the small copy of the search engine works.
  for (const address of new Set([hit.image, hit.thumbnail])) {
    if (!address) continue;
    try {
      const picture = await preparePicture(await download(address, signal));
      if (Math.min(picture.width, picture.height) >= MIN_SIDE) return { hit, picture };
    } catch {
      signal?.throwIfAborted();
    }
  }
  return null;
};

/** Results of several sets of words, the first of each, then the second of each. Blocked only when all are. */
export const searchAll = async (
  services: Services,
  queries: readonly string[],
  search: Parameters<typeof searchWeb>[2],
): Promise<Hit[]> => {
  const lists: Hit[][] = [];
  let blocked: unknown = null;
  for (const query of queries) {
    try {
      lists.push(await searchWeb(services, query, search));
    } catch (error) {
      if (!(error instanceof JobError) || error.code !== 'search_blocked') throw error;
      blocked = error;
    }
  }
  if (blocked && lists.length === 0) throw blocked;
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, place) => lists.flatMap((list) => list[place] ?? [])).flat();
};

/** Searches, downloads up to `limit` different pictures and checks them. Unrelated ones are left out. */
export const findFanArt = async (
  services: Services,
  ownerId: Id,
  subject: Subject,
  options: {
    limit: number;
    fresh?: boolean;
    signal?: AbortSignal;
    /** Sets of words whose results are taken in turn. */
    queries?: readonly string[];
    /** Only these results are loaded. */
    keep?: (hit: Hit) => boolean;
    /** Pictures that look like one of these are left out before the AI sees them. */
    taken?: readonly string[];
    /** Hears about every picture that is not used. */
    onRefused?: (address: string, isFinal: boolean) => void;
    /**
     * Who looks: the small model at all and the main one at the best (`both`), only the small one, whose answer
     * needs `lookAgain`, or the main one at each, because the reader sees all results of an own search.
     */
    look?: 'both' | 'first' | 'main';
    /** Addresses that were tried before. They are left out, and the new ones are added. */
    seen?: Set<string>;
  },
): Promise<FoundPicture[]> => {
  const { limit, fresh = false, signal, queries = [subject.query], seen = new Set() } = options;
  const { keep = () => true, taken = [], onRefused, look = 'both' } = options;
  const check = () => requireTicked(services.db, ownerId, chaptersOf(subject));
  const search = { fresh, check, ...(signal && { signal }) };
  const rank = createRanking(services.db, ownerId, subject.bookId, queries);
  const hits = rank(await searchAll(services, queries, search)).filter(
    (hit) => !seen.has(hit.image) && keep(hit),
  );
  const waiting = [...new Map(hits.map((hit) => [hit.image, hit])).values()].slice(0, limit * 3);
  const loaded: { hit: Hit; picture: Prepared }[] = [];
  while (waiting.length > 0 && loaded.length < limit) {
    const next = waiting.splice(0, PARALLEL_DOWNLOADS);
    for (const hit of next) seen.add(hit.image);
    const group = await Promise.all(next.map((hit) => loadHit(hit, signal)));
    for (const item of group) {
      if (!item || loaded.length >= limit) continue;
      const isCopy = [...taken, ...loaded.map(({ picture }) => picture.phash)].some(
        (phash) => distance(phash, item.picture.phash) <= SAME_PICTURE,
      );
      if (!isCopy) loaded.push(item);
    }
  }
  const verdicts = await (look === 'both' ? screenPictures : checkPictures)(
    services,
    ownerId,
    subject,
    loaded.map(({ hit, picture }) => ({ data: picture.screen, title: hit.title, page: hit.page })),
    { ...(signal && { signal }), ...(look === 'first' && FIRST_LOOK) },
  );
  return loaded.flatMap(({ hit, picture }, index): FoundPicture[] => {
    const verdict = verdicts[index];
    if (verdict && (verdict.verdict !== 'safe' || verdict.fit < USABLE_FIT)) {
      onRefused?.(hit.image, verdict.verdict === 'unrelated');
    }
    if (!verdict || verdict.verdict === 'unrelated') return [];
    return [
      {
        ...verdict,
        picture,
        address: hit.image,
        title: hit.title,
        artist: hit.artist,
        sourceName: new URL(hit.page).hostname.replace(/^www\./, ''),
        sourceUrl: hit.page,
      },
    ];
  });
};

/**
 * The look of the main model at the best of `found`, which it takes out of the list. The small one has let them
 * through, and both together accept almost nothing wrong. Unrelated ones are left out.
 */
export const lookAgain = async (
  services: Services,
  ownerId: Id,
  subject: Subject,
  found: FoundPicture[],
  options: { signal?: AbortSignal; onRefused?: (address: string, isFinal: boolean) => void },
): Promise<FoundPicture[]> => {
  const best = found.sort((a, b) => b.fit - a.fit).splice(0, FINALISTS);
  const verdicts = await checkPictures(
    services,
    ownerId,
    subject,
    best.map(({ picture, title, sourceUrl }) => ({ data: picture.screen, title, page: sourceUrl })),
    options.signal && { signal: options.signal },
  );
  return best.flatMap((item, index) => {
    const verdict = verdicts[index];
    if (!verdict || verdict.verdict !== 'safe' || verdict.fit < USABLE_FIT) {
      options.onRefused?.(item.address, verdict?.verdict === 'unrelated');
    }
    return verdict && verdict.verdict !== 'unrelated' ? [{ ...item, ...verdict }] : [];
  });
};

/** Stores safe fan art with its artist and source, or finds the copy that an earlier run stored. */
export const storeFanArt = async (
  services: Services,
  ownerId: Id,
  bookId: Id,
  found: FoundPicture,
): Promise<Id> => {
  const { db } = services;
  const stored = db
    .prepare<[Id, Id, string, string], Id>(
      `SELECT id FROM images WHERE owner_id = ? AND book_id = ? AND origin = 'fanart' AND doubtful = 0
         AND source_url = ? AND phash = ?`,
    )
    .pluck()
    .all(ownerId, bookId, found.sourceUrl, found.picture.phash)
    .find((id) => visibleRow(db, ownerId, 'image', id) !== null);
  if (stored) return stored;
  const { picture, chapterIds, description, artist, sourceName, sourceUrl } = found;
  const image = {
    bookId,
    origin: 'fanart' as const,
    alwaysVisible: false,
    doubtful: false,
    chapterId: null,
    deps: chapterIds,
    description,
    artist,
    sourceName,
    sourceUrl,
  };
  return storePrepared(services, ownerId, image, picture);
};
