/**
 * Benchmarks for the audio asset pipeline and the config wizard render path.
 *
 *   bun bench/audio-assets.ts
 *
 * Measures:
 *  1. Remote CDN fetch of the pinned @strudel/web bundle (median of 5).
 *  2. Warm local vendor fetch through a running BrowserBridge
 *     (/vendor/strudel-web.js served from the stat-validated in-memory
 *     SRI cache backed by the on-disk cache).
 *  3. 1,000-model select-list render with precomputed labels (new path)
 *     vs labels recomputed per render (old path).
 */

import { BrowserBridge } from '../src/audio/BrowserBridge.js';
import { VENDOR_SERVE_PATH, VENDOR_CDN_URL, ensureVendorAsset, verifySri } from '../src/audio/VendorAssetCache.js';
import { InlineConfig } from '../src/tui/InlineConfig.js';
import type { ModelInfo } from '../src/llm/OpenAIClient.js';

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

async function timeRemote(n: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const res = await fetch(VENDOR_CDN_URL);
    await res.arrayBuffer();
    out.push(performance.now() - t0);
  }
  return out;
}

async function timeLocal(bridgeUrl: string, n: number): Promise<number[]> {
  const out: number[] = [];
  const url = bridgeUrl.replace(/\/$/, '') + VENDOR_SERVE_PATH;
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const res = await fetch(url);
    await res.arrayBuffer();
    out.push(performance.now() - t0);
  }
  return out;
}

function makeModels(n: number): ModelInfo[] {
  return Array.from({ length: n }, (_, i) => ({ id: `model-${i}`, owned_by: 'org' }) as ModelInfo);
}

function benchRenderPrecomputed(models: ModelInfo[]): number {
  const ic = new InlineConfig('config', () => {});
  const w = ic.wizard;
  w.setModels(models);
  w.step = 'select-model';
  w.selectedIndex = 500;
  for (let i = 0; i < 500; i++) ic.render(60);
  const N = 10000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) ic.render(60);
  return (performance.now() - t0) / N;
}

/** Simulates the old path: labels recomputed from ModelInfo on every render. */
function benchRenderRecomputed(models: ModelInfo[]): number {
  const ic = new InlineConfig('config', () => {});
  const w = ic.wizard;
  w.setModels(models);
  w.step = 'select-model';
  w.selectedIndex = 500;
  // Override labels each render the way the old code recomputed them.
  const origRender = ic.render.bind(ic);
  const renderOld = (width: number) => {
    w.modelLabels = w.models.map((m) => (m.owned_by ? `${m.id}  (${m.owned_by})` : m.id));
    return origRender(width);
  };
  for (let i = 0; i < 500; i++) renderOld(60);
  const N = 10000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) renderOld(60);
  return (performance.now() - t0) / N;
}

async function main(): Promise<void> {
  console.log('== audio-assets benchmark ==\n');

  // Warm cache first so cold-start download cost is not in the measurement.
  const bytes = await ensureVendorAsset();
  console.log(`vendor asset: ${bytes.length} bytes, SHA-384 verified: ${verifySri(bytes)}\n`);

  console.log('remote CDN fetch (unpkg), 5 samples:');
  const remote = await timeRemote(5);
  for (const t of remote) console.log(`  ${(t / 1000).toFixed(3)}s`);
  const remoteMedian = median(remote);
  console.log(`  median: ${(remoteMedian / 1000).toFixed(3)}s\n`);

  const bridge = new BrowserBridge(() => {});
  bridge.start();
  try {
    const local = await timeLocal(bridge.url, 20);
    const localMedian = median(local);
    console.log(`warm local vendor fetch (median of 20): ${localMedian.toFixed(2)}ms`);
    console.log(`speedup vs remote median: ${(remoteMedian / localMedian).toFixed(1)}x  (target >= 10x)\n`);
  } finally {
    bridge.shutdown();
  }

  const models = makeModels(1000);
  const pre = benchRenderPrecomputed(models);
  const old = benchRenderRecomputed(models);
  console.log(`1,000-model select list render:`);
  console.log(`  labels recomputed per render (old): ${old.toFixed(4)}ms`);
  console.log(`  labels precomputed once (new):      ${pre.toFixed(4)}ms`);
  console.log(`  speedup: ${(old / pre).toFixed(1)}x  (target >= 4x)`);
}

await main();
