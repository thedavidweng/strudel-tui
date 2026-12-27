import { describe, test, expect } from 'bun:test';
import { SSEDecoder } from '../src/llm/SSEDecoder';

function encode(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function feedAll(decoder: SSEDecoder, chunks: Uint8Array[]): string[] {
  const out: string[] = [];
  for (const c of chunks) out.push(...decoder.push(c));
  out.push(...decoder.flush());
  return out;
}

describe('SSEDecoder', () => {
  test('decodes one payload per blank-line-delimited event', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: hello\n\n'), encode('data: world\n\n')])).toEqual(['hello', 'world']);
  });

  test('joins multiple data lines of one event with newline', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: {"a":\ndata: 1}\n\n')])).toEqual(['{"a":\n1}']);
  });

  test('handles data: with no space after colon', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data:nospace\n\n')])).toEqual(['nospace']);
  });

  test('skips comments and empty events', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('\n'), encode(':comment\n\n'), encode('data: kept\n\n')])).toEqual(['kept']);
  });

  test('non-data fields do not dispatch or join into the payload', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('event: ping\nid: 42\nretry: 1000\ndata: payload\n\n')])).toEqual(['payload']);
  });

  test('reassembles a payload split across byte chunks', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: hel'), encode('lo\n\n')])).toEqual(['hello']);
  });

  test('flushes a pending event at EOF without trailing delimiter', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: trailing')])).toEqual(['trailing']);
  });

  test('flushes accumulated data lines at EOF', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: a\ndata: b')])).toEqual(['a\nb']);
  });

  test('handles CRLF line endings', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: one\r\n\r\ndata: two\r\n\r\n')])).toEqual(['one', 'two']);
  });

  test('returns nothing for empty input', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [])).toEqual([]);
  });

  test('handles multiple events in one push', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: a\n\ndata: b\n\ndata: c\n\n')])).toEqual(['a', 'b', 'c']);
  });

  test('unicode whitespace-only lines dispatch blank-line events', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: first\n\u00a0\n\u2003\ndata: second\n\n')])).toEqual(['first', 'second']);
  });

  test('unicode whitespace around data lines matches string trim parity', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('\u00a0data: padded\u2003\n\n')])).toEqual(['padded']);
  });

  test('data prefix split across arbitrary byte boundaries', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('da'), encode('t'), encode('a: split\n\n')])).toEqual(['split']);
  });

  test('trailing ASCII whitespace is trimmed before decoding data', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: value \t\r\n\n')])).toEqual(['value']);
  });

  test('handles multi-byte UTF-8 split across pushes', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [
      encode('data: caf'),
      new Uint8Array([0xc3]),
      new Uint8Array([0xa9, 0x0a, 0x0a]),
    ])).toEqual(['café']);
  });

  test('exact parity at every two-chunk byte boundary', () => {
    const raw = encode('data: café\n\u00a0\ndata: zweite\n\n');
    for (let split = 1; split < raw.length; split++) {
      const d = new SSEDecoder();
      expect(feedAll(d, [raw.subarray(0, split), raw.subarray(split)])).toEqual(['café', 'zweite']);
    }
  });

  test('handles multi-byte UTF-8 completed just before flush', () => {
    const d = new SSEDecoder();
    expect(d.push(encode('data: caf'))).toEqual([]);
    expect(d.push(new Uint8Array([0xc3]))).toEqual([]);
    expect(d.push(new Uint8Array([0xa9]))).toEqual([]);
    expect(d.flush()).toEqual(['café']);
  });

  test('events emerge incrementally from push without flush', () => {
    const d = new SSEDecoder();
    expect(d.push(encode('data: fir'))).toEqual([]);
    expect(d.push(encode('st\n\ndata: sec'))).toEqual(['first']);
    expect(d.push(encode('ond\n\n'))).toEqual(['second']);
    expect(d.flush()).toEqual([]);
  });

  test('push after flush starts clean', () => {
    const d = new SSEDecoder();
    expect(feedAll(d, [encode('data: one\n\n')])).toEqual(['one']);
    expect(feedAll(d, [encode('data: two\n\n')])).toEqual(['two']);
  });

  test('large event fragmented into many small chunks', () => {
    const payload = 'x'.repeat(100_000);
    const raw = encode(`data: ${payload}\n\n`);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < raw.length; i += 997) chunks.push(raw.subarray(i, i + 997));
    const d = new SSEDecoder();
    expect(feedAll(d, chunks)).toEqual([payload]);
  });
});
