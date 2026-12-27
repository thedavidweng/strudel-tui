import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const VENDOR_VERSION = '1.2.6';
export const VENDOR_CDN_URL = `https://unpkg.com/@strudel/web@${VENDOR_VERSION}/dist/index.js`;
export const VENDOR_SRI_SHA384 = '6SxFGprJU+pzaOgfaK+HU0ILOMhDKJ6O5uAExCh2wD/WtS5I4xa2cKZpaUuozLlq';
export const VENDOR_SERVE_PATH = '/vendor/strudel-web.js';

interface VendorMemoryCache {
  path: string;
  size: number;
  mtimeMs: number;
  ino: number;
  bytes: Buffer;
}

const VENDOR_RESPONSE_HEADERS = {
  'Content-Type': 'application/javascript; charset=utf-8',
  'Cache-Control': 'public, max-age=31536000, immutable',
} as const;

let memoryCache: VendorMemoryCache | null = null;
let inflight: Promise<Buffer> | null = null;

export function vendorCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(base, 'strudel-tui', 'vendor');
}

export function vendorCachePath(): string {
  return join(vendorCacheDir(), 'strudel-web.js');
}

export function sha384Base64(data: Uint8Array): string {
  return createHash('sha384').update(data).digest('base64');
}

export function verifySri(data: Uint8Array): boolean {
  return sha384Base64(data) === VENDOR_SRI_SHA384;
}

function statMatches(cached: VendorMemoryCache, path: string): boolean {
  if (cached.path !== path) return false;
  try {
    const stat = statSync(path);
    return stat.size === cached.size && stat.mtimeMs === cached.mtimeMs && stat.ino === cached.ino;
  } catch {
    return false;
  }
}

function cacheAsset(path: string, bytes: Buffer): void {
  try {
    const stat = statSync(path);
    memoryCache = { path, size: stat.size, mtimeMs: stat.mtimeMs, ino: stat.ino, bytes };
  } catch {
    memoryCache = null;
  }
}

/** Reads the cached asset if present and integrity-valid, else null. */
export function readCachedAsset(): Buffer | null {
  const path = vendorCachePath();
  if (memoryCache) {
    if (statMatches(memoryCache, path)) return memoryCache.bytes;
    memoryCache = null;
  }

  let data: Buffer;
  try {
    data = readFileSync(path);
  } catch {
    return null;
  }
  if (!verifySri(data)) return null;
  cacheAsset(path, data);
  return data;
}

async function downloadAsset(): Promise<Buffer> {
  const res = await fetch(VENDOR_CDN_URL);
  if (!res.ok) throw new Error(`vendor download failed: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!verifySri(data)) {
    throw new Error('vendor download failed SHA-384 integrity check — refusing to cache untrusted bytes');
  }
  return data;
}

function writeAtomic(path: string, data: Buffer): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.strudel-web.js.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

export async function ensureVendorAsset(): Promise<Buffer> {
  const cached = readCachedAsset();
  if (cached) return cached;

  if (!inflight) {
    inflight = (async () => {
      const path = vendorCachePath();
      const data = await downloadAsset();
      try {
        writeAtomic(path, data);
        cacheAsset(path, data);
      } catch {
        // Serving the verified bytes is still correct when the disk is unwritable.
      }
      return data;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** Removes the cached file and memory entry (test hook / manual repair). */
export function clearVendorCache(): void {
  memoryCache = null;
  try {
    rmSync(vendorCachePath());
  } catch {
    // Already absent.
  }
}

export async function vendorAssetResponse(): Promise<Response> {
  const data = await ensureVendorAsset();
  const body = new Uint8Array(data.buffer, data.byteOffset, data.byteLength) as Uint8Array<ArrayBuffer>;
  return new Response(body, {
    headers: VENDOR_RESPONSE_HEADERS,
  });
}
