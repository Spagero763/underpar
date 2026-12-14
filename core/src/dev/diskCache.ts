import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CacheBackend, CacheEntry } from '../http';

const name = (key: string) => createHash('sha1').update(key).digest('hex').slice(0, 20) + '.json';

export function diskCache(dir: string): CacheBackend {
  const ready = mkdir(dir, { recursive: true });
  const hostFile = (host: string) => join(dir, `_last_${host.replace(/[^a-z0-9.]/gi, '_')}`);
  return {
    async get(key) {
      await ready;
      try {
        return JSON.parse(await readFile(join(dir, name(key)), 'utf8')) as CacheEntry;
      } catch {
        return null;
      }
    },
    async set(key, entry) {
      await ready;
      await writeFile(join(dir, name(key)), JSON.stringify(entry));
    },
    async lastCall(host) {
      try {
        return Number(await readFile(hostFile(host), 'utf8')) || 0;
      } catch {
        return 0;
      }
    },
    async markCall(host, at) {
      await ready;
      await writeFile(hostFile(host), String(at));
    },
  };
}
