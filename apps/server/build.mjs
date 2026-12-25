import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

// Result: dist/main.js, dist/web (when the web app was built) and the unchanged migrations/ next to dist/.
const here = import.meta.dirname;
rmSync(join(here, 'dist'), { recursive: true, force: true });
await build({
  entryPoints: [join(here, 'src/main.ts')],
  outfile: join(here, 'dist/main.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  // Native modules stay in node_modules. The banner gives bundled CommonJS packages a `require`.
  external: ['better-sqlite3', 'sharp'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
const web = join(here, '../web/dist');
if (existsSync(web)) cpSync(web, join(here, 'dist/web'), { recursive: true });
