// Lets `node --test` load modules that import siblings through the
// tsconfig `src/*` path alias (the Twenty bundler resolves it; plain Node does not).
// `src/shared/app-auth` -> <app>/src/shared/app-auth.ts (or .tsx).
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve as resolvePath } from 'node:path';

const APP_ROOT = resolvePath(import.meta.dirname, '..', '..');

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('src/')) {
    for (const ext of ['.ts', '.tsx']) {
      const file = resolvePath(APP_ROOT, specifier + ext);
      if (existsSync(file)) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
