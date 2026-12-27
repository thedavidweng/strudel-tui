/**
 * Benchmarks for the LLM byte/stream pipeline.
 *
 * Run with: bun bench/llm-stream.ts
 *
 * SSE scenarios are driven through the tree's public streaming parse API
 * (SSEParser over a ReadableStream) with identical chunking before and after
 * the decoder refactor, warmed up and reported as best-of-N. Scenarios:
 * - large-fragmented-events: 10 events x 500 KiB, delivered in 1 KiB chunks
 * - tiny-fragmented-events: 2,000 small events, delivered in 7-byte chunks
 * - chat-completion-decoder-tool-stream: 5k streamed tool argument chunks
 *   mapped through ChatCompletionDecoder
 * - tool-argument-assembly: 10k argument deltas accumulated into one string,
 *   using whatever accumulation strategy the source tree implements
 */

import { SSEParser } from '../src/llm/SSEParser.js';
import { ChatCompletionDecoder } from '../src/llm/ChatCompletionDecoder.js';

const ITERATIONS = 7;

function encode(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function makeStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

function fragment(data: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < data.length; i += size) out.push(data.subarray(i, i + size));
  return out;
}

async function parseAll(stream: ReadableStream<Uint8Array>): Promise<number> {
  const parser = new SSEParser(stream);
  let count = 0;
  let totalLen = 0;
  let data: string | null;
  while ((data = await parser.next()) !== null) {
    count++;
    totalLen += data.length;
  }
  parser.release();
  return count + totalLen; // sink to prevent dead-code elimination
}

interface Result {
  scenario: string;
  ms: number;
  heapKb: number;
  detail: string;
}

function heapUsedKb(): number {
  return process.memoryUsage().heapUsed / 1024;
}

async function bestOf(chunks: Uint8Array[]): Promise<{ ms: number; heapKb: number; sink: number }> {
  let best = Infinity;
  let heapKb = 0;
  let sink = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    Bun.gc(true);
    const heapBefore = heapUsedKb();
    const t0 = performance.now();
    sink = await parseAll(makeStream(chunks));
    const ms = performance.now() - t0;
    if (ms < best) {
      best = ms;
      heapKb = heapUsedKb() - heapBefore;
    }
  }
  return { ms: best, heapKb, sink };
}

async function benchLargeFragmented(): Promise<Result> {
  const payload = 'x'.repeat(500 * 1024);
  const events: string[] = [];
  for (let i = 0; i < 10; i++) events.push(`data: ${payload}\n\n`);
  const chunks = fragment(encode(events.join('')), 1024);

  const { ms, heapKb, sink } = await bestOf(chunks);
  return { scenario: 'large-fragmented-events', ms, heapKb, detail: `10x500KiB/1KiB chunks, sink=${sink}` };
}

async function benchTinyFragmented(): Promise<Result> {
  const events: string[] = [];
  for (let i = 0; i < 2000; i++) events.push(`data: ev${i}\n\n`);
  const chunks = fragment(encode(events.join('')), 7);

  const { ms, heapKb, sink } = await bestOf(chunks);
  return { scenario: 'tiny-fragmented-events', ms, heapKb, detail: `2000 events/7B chunks, sink=${sink}` };
}

async function benchChatCompletionDecoderToolStream(): Promise<Result> {
  const first = JSON.stringify({
    choices: [{
      delta: { tool_calls: [{ index: 0, id: 'call_0', type: 'function', function: { name: 'set_pattern', arguments: '' } }] },
      finish_reason: null,
    }],
  });
  const last = JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
  const deltas: string[] = [];
  for (let i = 0; i < 5000; i++) {
    const argumentDelta = `{"part${i}":${i},`;
    deltas.push(JSON.stringify({
      choices: [{
        delta: { tool_calls: [{ index: 0, function: { arguments: argumentDelta } }] },
        finish_reason: null,
      }],
    }));
  }

  let best = Infinity;
  let heapKb = 0;
  let sink = 0;
  for (let iter = 0; iter < ITERATIONS; iter++) {
    Bun.gc(true);
    const heapBefore = heapUsedKb();
    const decoder = new ChatCompletionDecoder();
    sink = 0;
    const t0 = performance.now();
    for (const event of decoder.push(first)) sink += event.type.length;
    for (const payload of deltas) {
      for (const event of decoder.push(payload)) sink += event.type.length;
    }
    for (const event of decoder.push(last)) {
      sink += event.type.length;
      if (event.type === 'tool_call_end') sink += event.arguments.length;
    }
    const ms = performance.now() - t0;
    if (ms < best) {
      best = ms;
      heapKb = heapUsedKb() - heapBefore;
    }
  }
  return {
    scenario: 'chat-completion-decoder-tool-stream',
    ms: best,
    heapKb,
    detail: `5k tool argument chunks, sink=${sink}`,
  };
}

async function benchToolArgumentAssembly(): Promise<Result> {
  // Use whatever accumulation strategy the source tree implements.
  const assemblerModule = await import('../src/llm/TextAssembler.js').catch(() => null);
  const deltas: string[] = [];
  for (let i = 0; i < 10_000; i++) deltas.push(`{"key${i}":"value","n":${i}}`);

  let best = Infinity;
  let heapKb = 0;
  let len = 0;
  for (let iter = 0; iter < ITERATIONS; iter++) {
    Bun.gc(true);
    const heapBefore = heapUsedKb();
    const t0 = performance.now();
    if (assemblerModule) {
      const asm = new assemblerModule.TextAssembler();
      for (const d of deltas) asm.push(d);
      len = asm.text().length;
    } else {
      let acc = '';
      for (const d of deltas) acc += d;
      len = acc.length;
    }
    const ms = performance.now() - t0;
    if (ms < best) {
      best = ms;
      heapKb = heapUsedKb() - heapBefore;
    }
  }
  return {
    scenario: 'tool-argument-assembly',
    ms: best,
    heapKb,
    detail: `10k deltas -> ${len} chars, impl=${assemblerModule ? 'TextAssembler' : 'string+='}`,
  };
}

const results: Result[] = [];
// Tiny first: it is the most allocation-sensitive measurement, so it runs
// before the large scenario has fragmented the heap. Same order before/after.
results.push(await benchTinyFragmented());
results.push(await benchLargeFragmented());
results.push(await benchChatCompletionDecoderToolStream());
results.push(await benchToolArgumentAssembly());

console.log('\nllm-stream benchmark results (best of ' + ITERATIONS + ')');
console.log('============================');
for (const r of results) {
  console.log(`${r.scenario}: ${r.ms.toFixed(2)} ms, heap delta ${r.heapKb.toFixed(0)} KiB (${r.detail})`);
}
