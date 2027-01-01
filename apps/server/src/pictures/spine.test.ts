import { type AiSpine, Book, type Id } from '@epigraph/shared';
import { allOrds, encodePng, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { visibleFile, visibleRow } from '../db/visible';
import { storeTinyNovel } from '../db/visible-fixture';
import { temporaryFolder } from '../epub/test-epub';
import { JobError, type JobRun } from '../jobs/index';
import { createTestServices } from '../testing/index';
import { preparePicture } from './prepare';
import { type Hit, loadHit, searchAll } from './search';
import { planSpines, runSpineJob, spineHits, standing } from './spine';
import { storeImage } from './store';
import { type Corners, isFlatShape, slantOf, straighten } from './straighten';

vi.mock('./search', async (original) => ({
  ...(await original<typeof import('./search')>()),
  searchAll: vi.fn(),
  loadHit: vi.fn(),
}));

const hit = (name: string, title: string): Hit => ({
  image: `https://photos.example/${name}.jpg`,
  thumbnail: null,
  page: `https://shop.example/${name}`,
  title,
  artist: null,
});

type Spine = AiSpine['spines'][number];
const at = (...corners: [number, number][]) => corners.map(([x, y]) => ({ x, y }));

/** A photo with a red spine that is blue at its head, from 250 to 310 and from 100 to 500. */
const PHOTO = encodePng(600, 600, (x, y) =>
  x >= 250 && x < 310 && y >= 100 && y < 500 ? (y < 200 ? [20, 20, 220] : [220, 20, 20]) : [120, 120, 120],
);
const SPINE: Spine = {
  photo: 'photo-1',
  isSameDesign: true,
  corners: at([250, 100], [310, 100], [310, 500], [250, 500]),
  head: 'top',
};

describe('the search for a spine', () => {
  let temp: ReturnType<typeof temporaryFolder>;
  beforeEach(() => {
    temp = temporaryFolder();
    vi.mocked(searchAll)
      .mockReset()
      .mockResolvedValue([hit('one', 'Spine')]);
    vi.mocked(loadHit)
      .mockReset()
      .mockImplementation(async (found) => ({ hit: found, picture: await preparePicture(PHOTO) }));
  });
  afterEach(() => temp.remove());

  /** `near` answers the close look. The others answer the choice among all photos. */
  const setUp = (choice: Spine[], near: (call: number) => Spine[] = () => []) => {
    let looks = 0;
    const test = createTestServices({
      dataDir: temp.folder,
      engine: {
        answer: ({ effort }) => ({ spines: effort === 'low' ? near(++looks) : choice }),
      },
    });
    const { services, db, ownerId } = test;
    services.config.pictures.searxngUrl = 'http://search.example';
    storeTinyNovel(db, ownerId, allOrds());
    // The pictures of the fixture have no files.
    db.prepare('UPDATE books SET cover_image_id = NULL').run();
    const run = {
      bookId: fixtureIds.book,
      ownerId,
      signal: new AbortController().signal,
    } as unknown as JobRun;
    const book = () => Book.parse(visibleRow(db, ownerId, 'book', fixtureIds.book)?.data);
    return { ...test, book, job: () => runSpineJob(run, services) };
  };

  // The close look shows the spine with a margin of its own width: 180 by 520 pixels, enlarged to 346 by 1000.
  const NEAR = { ...SPINE, corners: at([115, 115], [231, 115], [231, 885], [115, 885]) };

  it('cuts the spine out of the photo and shows it on every device', async () => {
    const { db, ownerId, services, published, book, job } = setUp([SPINE], () => [NEAR]);
    const before = visibleRow(db, ownerId, 'book', fixtureIds.book)?.rev ?? 0;
    expect(book().spine).toBeNull();
    await job();
    const spine = book().spine;
    expect(spine).toMatchObject({ height: 640 });
    expect(visibleRow(db, ownerId, 'book', fixtureIds.book)?.rev).toBeGreaterThan(before);
    expect(published.map(({ type }) => type)).toEqual(['sync']);

    const file = visibleFile(db, ownerId, spine?.files.screen as Id);
    expect(file?.mime).toBe('image/webp');
    const picture = sharp(services.files.path(file?.sha256 as string));
    expect(await picture.metadata()).toMatchObject({ width: spine?.width, height: 640 });
    const { data, info } = await picture.raw().toBuffer({ resolveWithObject: true });
    const colour = (y: number) => [...data.subarray((y * info.width + 40) * info.channels).subarray(0, 3)];
    expect(colour(60)[2]).toBeGreaterThan(180);
    expect(colour(500)[0]).toBeGreaterThan(180);

    // Old files go when nothing refers to them. This one stays.
    db.prepare("UPDATE files SET created_at = '2020-01-01T00:00:00.000Z'").run();
    await services.files.cleanUp(db);
    expect(visibleFile(db, ownerId, spine?.files.screen as Id)).not.toBeNull();
    db.prepare("UPDATE books SET deleted_at = '2027-01-01T00:00:00.000Z'").run();
    expect(visibleFile(db, ownerId, spine?.files.screen as Id)).toBeNull();
  });

  it('searches once for each book, whether it finds something or not', async () => {
    const { services, book, job } = setUp([]);
    planSpines(services);
    expect(services.jobs.added).toMatchObject([{ kind: 'book_spine', bookId: fixtureIds.book }]);
    await job();
    expect(book().spine).toBeNull();
    expect(services.engine.calls).toHaveLength(1);

    services.jobs.added.length = 0;
    planSpines(services);
    await job();
    expect(services.jobs.added).toEqual([]);
    expect(searchAll).toHaveBeenCalledOnce();
  });

  it('asks no AI when the web shows nothing, and plans nothing without a search', async () => {
    vi.mocked(loadHit).mockResolvedValue(null);
    const { services, job } = setUp([SPINE]);
    services.config.pictures.searxngUrl = null;
    planSpines(services);
    expect(services.jobs.added).toEqual([]);
    await job();
    expect(services.engine.calls).toEqual([]);
  });

  it('looks at the next photo when the best one is seen from the side', async () => {
    const other = encodePng(600, 600, (x, y) => (x + y < 500 ? [240, 240, 240] : [10, 60, 10]));
    vi.mocked(searchAll).mockResolvedValue([hit('one', 'Spine'), hit('two', 'Spine')]);
    vi.mocked(loadHit).mockImplementation(async (found) => ({
      hit: found,
      picture: await preparePicture(found.image.includes('two') ? other : PHOTO),
    }));
    const slanted = { ...NEAR, corners: at([115, 115], [231, 215], [231, 885], [115, 785]) };
    const { services, db, job } = setUp(
      [{ ...SPINE, photo: 'photo-2', isSameDesign: false }, SPINE, { ...SPINE, photo: 'photo-9' }],
      (look) => [look === 1 ? slanted : NEAR],
    );
    await job();
    expect(services.engine.calls).toHaveLength(3);
    // The design of the cover goes first, whatever order the AI gives.
    expect(db.prepare('SELECT spine_source_url FROM books').pluck().get()).toBe('https://shop.example/two');
  });

  it('shows the cover to the AI, and no photo that is only the cover again', async () => {
    const front = encodePng(300, 450, (x, y) =>
      (Math.floor(x / 60) + Math.floor(y / 90)) % 2 ? [90, 20, 20] : [230, 220, 90],
    );
    vi.mocked(searchAll).mockResolvedValue([hit('front', 'Spine'), hit('one', 'Spine')]);
    vi.mocked(loadHit).mockImplementation(async (found) => ({
      hit: found,
      picture: await preparePicture(found.image.includes('front') ? front : PHOTO),
    }));
    const { services, db, ownerId, job } = setUp([SPINE], () => [NEAR]);
    const cover = await storeImage(services, ownerId, {
      bookId: fixtureIds.book,
      origin: 'book',
      data: front,
      alwaysVisible: true,
      doubtful: false,
      chapterId: null,
      deps: [],
      description: null,
      artist: null,
      sourceName: null,
      sourceUrl: null,
    });
    db.prepare('UPDATE books SET cover_image_id = ?').run(cover);
    await job();
    expect(services.engine.calls.map(({ images }) => images?.map(({ key }) => key))).toEqual([
      ['cover', 'photo-1'],
      ['cover', 'photo-1'],
    ]);
    expect(db.prepare('SELECT spine_source_url FROM books').pluck().get()).toBe('https://shop.example/one');
  });

  it('waits for a blocked search and then goes on', async () => {
    vi.mocked(searchAll).mockRejectedValueOnce(new JobError('search_blocked'));
    const { book, job } = setUp([SPINE], () => [NEAR]);
    await expect(job()).rejects.toMatchObject({ code: 'search_blocked', waitUntil: expect.any(String) });
    await job();
    expect(book().spine).not.toBeNull();
  });
});

it('puts results first that name the book and its spine', () => {
  const hits = [
    hit('a', 'Another Book spine'),
    hit('b', 'Harbour Light'),
    hit('c', 'Harbour Light, signed hardcover'),
    hit('harbour-light-spine', 'Photo'),
    hit('b', 'Harbour Light'),
  ];
  expect(spineHits(hits, 'Harbour Light: A Novel').map(({ image }) => image.slice(23))).toEqual([
    'harbour-light-spine.jpg',
    'c.jpg',
    'b.jpg',
    'a.jpg',
  ]);
});

describe('corners', () => {
  const lying = at([100, 50], [500, 50], [500, 110], [100, 110]);
  const standingUp = at([10, 10], [50, 10], [50, 300], [10, 300]);

  it.each([
    ['a standing book', standingUp, 'top', [10, 10], [50, 10]],
    ['corners in another order', [...standingUp].reverse(), 'top', [10, 10], [50, 10]],
    ['a book that lies with its head at the left', lying, 'left', [100, 110], [100, 50]],
    ['a book that lies with its head at the right', lying, 'right', [500, 50], [500, 110]],
    // The head is always a short side.
    ['a lying book that is called standing', lying, 'top', [100, 110], [100, 50]],
  ] as const)('are put in order for %s', (_, corners, head, first, second) => {
    const found = standing({ corners: [...corners], head });
    expect(found?.slice(0, 2)).toEqual(at([...first], [...second]));
    expect(isFlatShape(found as Corners)).toBe(true);
  });

  it('must be four', () => {
    expect(standing({ corners: standingUp.slice(0, 3), head: 'top' })).toBeNull();
  });

  it('show how slanted a photo is', () => {
    expect(slantOf(standingUp as Corners)).toBeCloseTo(0);
    expect(slantOf(at([0, 0], [100, 100], [100, 500], [0, 400]) as Corners)).toBeCloseTo(45);
  });
});

it('makes a shape in perspective upright', async () => {
  // White inside a tilted shape, black around it.
  const corners = at([40, 20], [160, 40], [150, 180], [50, 190]) as Corners;
  const inside = (x: number, y: number) =>
    corners.every((point, index) => {
      const next = corners[(index + 1) % 4] as { x: number; y: number };
      return (next.x - point.x) * (y - point.y) - (next.y - point.y) * (x - point.x) >= 0;
    });
  const photo = encodePng(200, 200, (x, y) => (inside(x, y) ? [255, 255, 255] : [0, 0, 0]));
  const upright = await straighten(photo, corners, { width: 60, height: 90 });
  // `stats` looks at the picture as it came in, so the part is cut out first.
  const middle = await sharp(upright).extract({ left: 3, top: 3, width: 54, height: 84 }).png().toBuffer();
  for (const { min } of (await sharp(middle).stats()).channels) expect(min).toBeGreaterThan(235);
});
