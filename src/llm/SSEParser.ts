import { SSEDecoder } from './SSEDecoder.js';

/**
 * Thin ReadableStream adapter over SSEDecoder. The public API is unchanged:
 * `next()` yields one event payload per blank-line-delimited SSE event and
 * null at end-of-stream.
 */
export class SSEParser {
  private _reader: ReadableStreamDefaultReader<Uint8Array>;
  private _decoder = new SSEDecoder();
  private _queue: string[] = [];
  private _queueHead = 0;
  private _flushed = false;

  constructor(stream: ReadableStream<Uint8Array>) {
    this._reader = stream.getReader();
  }

  async next(): Promise<string | null> {
    while (this._queueHead >= this._queue.length) {
      if (this._flushed) return null;
      this._queueHead = 0;
      const { done, value } = await this._reader.read();
      if (done) {
        this._flushed = true;
        this._queue = this._decoder.flush();
      } else {
        this._queue = this._decoder.push(value);
      }
    }
    return this._queue[this._queueHead++];
  }

  release(): void {
    try {
      this._reader.releaseLock();
    } catch {
    }
  }
}
