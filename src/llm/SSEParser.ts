export class SSEParser {
  private _reader: ReadableStreamDefaultReader<Uint8Array>;
  private _decoder = new TextDecoder();
  private _buffer = '';
  private _offset = 0;
  private _firstData: string | null = null;
  private _dataLines: string[] | null = null;
  private _done = false;

  constructor(stream: ReadableStream<Uint8Array>) {
    this._reader = stream.getReader();
  }

  async next(): Promise<string | null> {
    if (this._done) return null;

    while (true) {
      const nlIdx = this._buffer.indexOf('\n', this._offset);
      if (nlIdx >= 0) {
        const line = stripCr(this._buffer.slice(this._offset, nlIdx));
        this._offset = nlIdx + 1;
        const trimmedLine = line.trim();

        if (trimmedLine === '') {
          const event = this._flushEvent();
          if (event !== null) return event;
          continue;
        }

        const data = extractData(trimmedLine);
        if (data !== null) this._appendData(data);
        continue;
      }

      const { done, value } = await this._reader.read();
      if (done) {
        this._done = true;
        const rest = stripCr(this._buffer.slice(this._offset));
        this._buffer = '';
        this._offset = 0;
        if (rest.trim() !== '') {
          const data = extractData(rest.trim());
          if (data !== null) this._appendData(data);
        }
        return this._flushEvent();
      }
      if (this._offset > 0) {
        this._buffer = this._buffer.slice(this._offset);
        this._offset = 0;
      }
      this._buffer += this._decoder.decode(value, { stream: true });
    }
  }

  release(): void {
    try {
      this._reader.releaseLock();
    } catch {
    }
  }

  private _appendData(data: string): void {
    if (this._firstData === null) {
      this._firstData = data;
    } else {
      (this._dataLines ??= [this._firstData]).push(data);
    }
  }

  private _flushEvent(): string | null {
    if (this._firstData === null) return null;
    const payload = this._dataLines ? this._dataLines.join('\n') : this._firstData;
    this._firstData = null;
    this._dataLines = null;
    return payload;
  }
}

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function extractData(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const rest = line.slice(5);
  return rest.startsWith(' ') ? rest.slice(1) : rest;
}
