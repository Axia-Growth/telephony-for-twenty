/**
 * Filesystem RecordingStore. Keys are relative paths like "calls/<id>.mp3";
 * anything that could escape the root directory is rejected.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { RecordingStore } from './types.js';

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function createFsRecordingStore(rootDir: string): RecordingStore {
  const root = path.resolve(rootDir);
  const resolve = (key: string) => {
    if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error('invalid recording key');
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new Error('invalid recording key');
    return full;
  };
  return {
    async put(key, bytes, contentType) {
      const full = resolve(key);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, bytes);
      await writeFile(`${full}.type`, contentType);
    },
    async get(key) {
      const full = resolve(key);
      try {
        const [bytes, contentType] = await Promise.all([readFile(full), readFile(`${full}.type`, 'utf8').catch(() => 'application/octet-stream')]);
        return { bytes: new Uint8Array(bytes), contentType };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
      }
    },
    async delete(key) {
      const full = resolve(key);
      await rm(full, { force: true });
      await rm(`${full}.type`, { force: true });
    },
  };
}

/** In-memory RecordingStore (tests). */
export function createMemoryRecordingStore(): RecordingStore & { items: Map<string, { bytes: Uint8Array; contentType: string }> } {
  const items = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    items,
    async put(key, bytes, contentType) {
      items.set(key, { bytes, contentType });
    },
    async get(key) {
      return items.get(key) ?? null;
    },
    async delete(key) {
      items.delete(key);
    },
  };
}
