// Bundle the browser dialer and standby pages (src/browser/*) into public/build/.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outdir = path.join(root, 'public/build');
await mkdir(outdir, { recursive: true });

await build({
  entryPoints: {
    dialer: path.join(root, 'src/browser/dialer.ts'),
    standby: path.join(root, 'src/browser/standby.ts'),
  },
  outdir,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  sourcemap: true,
  legalComments: 'linked',
  logLevel: 'info',
});
