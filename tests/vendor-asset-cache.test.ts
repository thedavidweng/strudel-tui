import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let cacheRoot: string;

// Each test gets an isolated XDG_CACHE_HOME; the module reads it per call.
beforeEach(() => {
  cacheRoot = mkdtempSync(join(tmpdir(), 'vendor-cache-test-'));
  process.env.XDG_CACHE_HOME = cacheRoot;
});

afterEach(() => {
  delete process.env.XDG_CACHE_HOME;
  rmSync(cacheRoot, { recursive: true, force: true });
});

async function loadModule() {
  // Bun caches modules, but vendorCacheDir() reads the env at call time.
  return await import('../src/audio/VendorAssetCache');
}

describe('VendorAssetCache', () => {
  test('cache dir honors XDG_CACHE_HOME', async () => {
    const mod = await loadModule();
    expect(mod.vendorCacheDir()).toBe(join(cacheRoot, 'strudel-tui', 'vendor'));
  });

  test('ensureVendorAsset downloads, verifies and caches the pinned asset', async () => {
    const mod = await loadModule();
    const data = await mod.ensureVendorAsset();
    expect(data.length).toBeGreaterThan(1000);
    expect(mod.verifySri(data)).toBe(true);
    expect(existsSync(mod.vendorCachePath())).toBe(true);
  });

  test('warm cache performs zero network fetches', async () => {
    const mod = await loadModule();
    await mod.ensureVendorAsset();

    const originalFetch = globalThis.fetch;
    let fetchCount = 0;
    globalThis.fetch = (async (...args: unknown[]) => {
      fetchCount++;
      return originalFetch(...(args as [never]));
    }) as typeof fetch;
    try {
      const data = await mod.ensureVendorAsset();
      expect(mod.verifySri(data)).toBe(true);
      expect(fetchCount).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('corrupt cache is auto-refetched', async () => {
    const mod = await loadModule();
    await mod.ensureVendorAsset();

    // Corrupt the cache on disk.
    writeFileSync(mod.vendorCachePath(), 'corrupted-bytes');
    expect(mod.readCachedAsset()).toBeNull();

    const data = await mod.ensureVendorAsset();
    expect(mod.verifySri(data)).toBe(true);
  });

  test('verifySri rejects tampered bytes', async () => {
    const mod = await loadModule();
    expect(mod.verifySri(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  test('vendorAssetResponse serves javascript with immutable cache header', async () => {
    const mod = await loadModule();
    const res = await mod.vendorAssetResponse();
    expect(res.headers.get('Content-Type')).toContain('application/javascript');
    expect(res.headers.get('Cache-Control')).toContain('immutable');
    const body = Buffer.from(await res.arrayBuffer());
    expect(mod.verifySri(body)).toBe(true);
  });
});
