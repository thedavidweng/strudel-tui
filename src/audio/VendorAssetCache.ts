import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Local cache for the pinned @strudel/web browser bundle.
 *
 * The audio engine page needs exactly one vendor asset:
 * `@strudel/web@1.2.6/dist/index.js`. Fetching it from the CDN on every
 * page load costs a network round-trip and breaks offline use, so the
 * bytes are cached under `${XDG_CACHE_HOME:-~/.cache}/strudel-tui/vendor/`
 * after a first download, and served from disk afterwards with zero
 * network fetches.
 *
 * Integrity is mandatory: the pinned SHA-384 is verified on every read,
 * a corrupt cache entry is deleted and refetched, and writes are atomic
 * (temp file + rename) so a crash mid-write can never leave a partial
 * file that a later run would serve.
 */

export const VENDOR_VERSION = '1.2.6';
export const VENDOR_CDN_URL = `https://unpkg.com/@strudel/web@${VENDOR_VERSION}/dist/index.js`;
export const VENDOR_SRI_SHA384 = '6SxFGprJU+pzaOgfaK+HU0ILOMhDKJ6O5uAExCh2wD/WtS5I4xa2cKZpaUuozLlq';
export const VENDOR_SERVE_PATH = '/vendor/strudel-web.js';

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

/** Reads the cached asset if present and integrity-valid, else null. */
export function readCachedAsset(): Buffer | null {
  const path = vendorCachePath();
  if (!existsSync(path)) return null;
  try {
    const data = readFileSync(path);
    if (verifySri(data)) return data;
  } catch {
    // Unreadable cache is treated as absent.
  }
  return null;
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
  mkdirSync(vendorCacheDir(), { recursive: true });
  const tmp = join(vendorCacheDir(), `.strudel-web.js.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

let inflight: Promise<Buffer> | null = null;

/**
 * Returns the asset bytes, using the warm cache when valid and fetching
 * the pinned CDN URL exactly once otherwise. A corrupt cache entry is
 * removed and refetched automatically.
 */
export async function ensureVendorAsset(): Promise<Buffer> {
  const cached = readCachedAsset();
  if (cached) return cached;

  if (!inflight) {
    inflight = (async () => {
      const data = await downloadAsset();
      try {
        writeAtomic(vendorCachePath(), data);
      } catch {
        // A cache write failure must not break audio: serve the bytes anyway.
      }
      return data;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** Removes the cached file (test hook / manual repair). */
export function clearVendorCache(): void {
  try {
    rmSync(vendorCachePath());
  } catch {
    // Already absent.
  }
}

/** Response for the vendor route: local bytes, correct MIME, long cache. */
export async function vendorAssetResponse(): Promise<Response> {
  const data = await ensureVendorAsset();
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
