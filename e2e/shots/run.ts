/**
 * Makes the pictures of the README: `npm run build && npm run shots -w @epigraph/e2e`. It fills a temporary
 * database with the invented novel and the drawings of `art.ts`, and opens the built app on it.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Id, newId, type RecapBody } from '@epigraph/shared';
import { fixtureCardId, fixtureIds } from '@epigraph/shared/fixtures/tiny-novel';
import { type BrowserContextOptions, chromium, devices, type Page } from '@playwright/test';
import sharp from 'sharp';
import { ensureUser } from '../../apps/server/src/auth/index';
import { openDb } from '../../apps/server/src/db/index';
import { migrate } from '../../apps/server/src/db/migrate';
import { storeTinyNovel } from '../../apps/server/src/db/visible-fixture';
import { createFileStore } from '../../apps/server/src/files/index';
import { preparePicture } from '../../apps/server/src/pictures/prepare';
import { addToCard, storeFiles, storeImage } from '../../apps/server/src/pictures/store';
import { createTestServices } from '../../apps/server/src/testing/index';
import * as art from './art';

const OUT = join(import.meta.dirname, '../../docs/images');
/** Read up to Chapter 7, where the masked keeper appears. */
const READ = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const fill = async (dataDir: string) => {
  const db = openDb(join(dataDir, 'epigraph.db'));
  migrate(db);
  const services = { ...createTestServices({ dataDir }).services, db, files: createFileStore(dataDir) };
  const ownerId = ensureUser(db, 'reader@localhost', 'Reader').id;
  storeTinyNovel(db, ownerId, READ);
  const png = async (svg: string) => new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());

  const redraw = async (id: Id, svg: string) => {
    const picture = await preparePicture(await png(svg));
    const files = await storeFiles(services, ownerId, picture);
    db.prepare(
      `UPDATE images SET doubtful = 0, artist = NULL, source_name = NULL, source_url = NULL, origin = 'book',
         description = 'Picture', palette = :palette, width = :width, height = :height, phash = :phash,
         blur_file_id = :blur_file_id, thumb_file_id = :thumb_file_id, screen_file_id = :screen_file_id,
         original_file_id = :original_file_id WHERE id = :id`,
    ).run({ ...files, palette: JSON.stringify(picture.palette), id });
    return picture;
  };
  const cover = await redraw(fixtureIds.image('cover'), art.cover);
  db.prepare("UPDATE books SET palette = ?, author = 'Invented Author'").run(JSON.stringify(cover.palette));
  await redraw(fixtureIds.image('bird'), art.tollbird);
  await redraw(fixtureIds.image('tessa'), art.tessa);

  const add = (svg: string, ord: number, description: string) =>
    png(svg).then((data) =>
      storeImage(services, ownerId, {
        bookId: fixtureIds.book,
        origin: 'book',
        alwaysVisible: false,
        doubtful: false,
        chapterId: fixtureIds.chapter(ord),
        description,
        artist: null,
        sourceName: null,
        sourceUrl: null,
        deps: [fixtureIds.chapter(ord)],
        data,
      }),
    );
  const setHero = db.prepare('UPDATE cards SET hero_image_id = ? WHERE id = ?');
  setHero.run(fixtureIds.image('tessa'), fixtureCardId('Tessa Venn'));
  for (const [name, svg, ord] of [
    ['Odile Venn', art.odile, 0],
    ['Gull Rock', art.gullRock, 0],
    ['Isolde Venn', art.isolde, 1],
    ['Pim Venn', art.pim, 2],
    ['Drowned Stair', art.drownedStair, 2],
    ['Corvin Hale', art.corvin, 3],
    ['Marten Venn', art.marten, 4],
    ['Lamp Watch', art.fourBoats, 5],
    ['The keeper', art.keeper, 8],
    ['Salt lantern', art.saltLantern, 7],
  ] as const) {
    const cardId = fixtureCardId(name);
    const imageId = await add(svg, ord, name);
    addToCard(db, ownerId, { cardId, imageId, role: 'gallery' }, 1);
    setHero.run(imageId, cardId);
  }

  for (const [ord, svg, after, caption] of [
    [2, art.lowWater, 'The walk to Gull Rock', 'Tessa and Pim cross the white stones at low water'],
    [4, art.supper, 'The Venns at dinner', 'Burnt leeks at the table of the Venns'],
    [5, art.fourBoats, 'The lamp goes dark', 'The Lamp Watch rows towards the rock on one rope'],
  ] as const) {
    const imageId = await add(svg, ord, caption);
    const chapterId = fixtureIds.chapter(ord);
    const row = db.prepare('SELECT body FROM recaps WHERE chapter_id = ?').pluck().get(chapterId);
    const body = JSON.parse(String(row)) as RecapBody;
    const at = body.blocks.findIndex((block) => 'title' in block && block.title === after);
    if (at < 0) throw new Error(`Chapter ${ord} has no part "${after}"`);
    body.blocks.splice(at + 1, 0, { type: 'picture', id: newId(), imageId, caption, cardId: null });
    db.prepare('UPDATE recaps SET body = ? WHERE chapter_id = ?').run(JSON.stringify(body), chapterId);
  }
  db.close();
};

const start = async (dataDir: string) => {
  const main = join(import.meta.dirname, '../../apps/server/dist/main.js');
  const child = spawn(process.execPath, [main], {
    env: { PATH: process.env.PATH, AUTH_MODE: 'dev', AI_ENGINE: 'fake', DATA_DIR: dataDir, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const address = await new Promise<string>((resolve, reject) => {
    child.stdout.on('data', (data: Buffer) => {
      const found = /on (http:\/\/127\.0\.0\.1:\d+)/.exec(data.toString())?.[1];
      if (found) resolve(found);
    });
    child.on('exit', () => reject(new Error('The server did not start.')));
  });
  const stop = async () => {
    child.kill('SIGTERM');
    await once(child, 'exit');
  };
  return { address, stop };
};

const book = `/books/${fixtureIds.book}`;
const recap = (ord: number) => `${book}/chapters/${fixtureIds.chapter(ord)}`;
const { defaultBrowserType: _, ...phone } = devices['iPhone 14'];

/** `at`: the caption of a picture that is scrolled to the top. */
const shots: { name: string; path: string; on: 'phone' | 'laptop'; at?: string }[] = [
  { name: 'recap', path: recap(2), on: 'laptop' },
  { name: 'cards', path: `${book}/cards`, on: 'laptop' },
  { name: 'library-phone', path: '/', on: 'phone' },
  { name: 'home-phone', path: book, on: 'phone' },
  { name: 'recap-phone', path: recap(2), on: 'phone', at: 'Tessa and Pim cross' },
  { name: 'card-phone', path: `${book}/cards/${fixtureCardId('Tessa Venn')}`, on: 'phone' },
  { name: 'map-phone', path: `${book}/map`, on: 'phone' },
  { name: 'mystery-phone', path: `${book}/mysteries`, on: 'phone' },
];

const shoot = async (page: Page, address: string, { name, path, at }: (typeof shots)[number]) => {
  await page.goto(address + path);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  // The connection for events stays open, so the network never becomes idle.
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  if (at) {
    await page
      .getByRole('figure')
      .filter({ hasText: at })
      .evaluate((figure) => {
        figure.style.scrollMarginTop = '7rem';
        figure.scrollIntoView();
      });
    await page.waitForTimeout(1500);
  }
  await page.evaluate(() => Promise.all(document.getAnimations().map((item) => item.finished)));
  await sharp(await page.screenshot())
    .webp({ quality: 86 })
    .toFile(join(OUT, `${name}.webp`));
};

const dataDir = mkdtempSync(join(tmpdir(), 'epigraph-shots-'));
await fill(dataDir);
mkdirSync(OUT, { recursive: true });
const server = await start(dataDir);
const browser = await chromium.launch();
try {
  const sizes: Record<'phone' | 'laptop', BrowserContextOptions> = {
    phone: { ...phone, deviceScaleFactor: 2 },
    laptop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 },
  };
  for (const on of ['phone', 'laptop'] as const) {
    const page = await (await browser.newContext(sizes[on])).newPage();
    page.setDefaultTimeout(10_000);
    for (const shot of shots.filter((item) => item.on === on)) await shoot(page, server.address, shot);
  }
} finally {
  await browser.close();
  await server.stop();
  rmSync(dataDir, { recursive: true, force: true });
}
