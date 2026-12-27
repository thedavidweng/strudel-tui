const DATA_PREFIX = [0x64, 0x61, 0x74, 0x61, 0x3a];

/** Incremental byte-level SSE decoder: `push` returns completed event payloads and `flush` drains EOF. */
export class SSEDecoder {
  private _decoder = new TextDecoder();
  private _pending: Uint8Array[] = [];
  private _pendingBytes = 0;
  private _scratch = new Uint8Array(16 * 1024);
  private _scratchLen = 0;
  private _firstData: string | null = null;
  private _dataLines: string[] | null = null;

  push(bytes: Uint8Array): string[] {
    const events: string[] = [];
    let start = 0;

    if (this._pendingBytes > 0) {
      const newline = indexOfNewline(bytes, 0);
      if (newline < 0) {
        this._appendPending(bytes);
        return events;
      }
      this._appendPending(bytes, 0, newline);
      this._processPendingLine(events);
      start = newline + 1;
    }

    let lineStart = start;
    while (lineStart < bytes.length) {
      const newline = indexOfNewline(bytes, lineStart);
      if (newline < 0) {
        this._appendPending(bytes, lineStart, bytes.length);
        break;
      }
      this._processSingleLine(bytes, lineStart, newline, events);
      lineStart = newline + 1;
    }
    return events;
  }

  flush(): string[] {
    const events: string[] = [];
    if (this._pendingBytes > 0) this._processPendingLine(events);
    const event = this._flushEvent();
    if (event !== null) events.push(event);
    this._pending = [];
    this._pendingBytes = 0;
    this._scratchLen = 0;
    return events;
  }

  private _appendPending(bytes: Uint8Array, start = 0, end = bytes.length): void {
    const length = end - start;
    if (length <= 0) return;
    if (this._pending.length === 0) {
      if (length <= 256 && this._scratchLen + length <= this._scratch.length) {
        if (length <= 64) {
          for (let i = 0; i < length; i++) this._scratch[this._scratchLen + i] = bytes[start + i];
        } else {
          this._scratch.set(bytes.subarray(start, end), this._scratchLen);
        }
        this._scratchLen += length;
        this._pendingBytes += length;
        return;
      }
      if (this._scratchLen > 0) {
        this._pending.push(this._scratch.slice(0, this._scratchLen));
        this._scratchLen = 0;
      }
    }
    this._pending.push(start === 0 && end === bytes.length ? bytes : bytes.subarray(start, end));
    this._pendingBytes += length;
  }

  private _processPendingLine(events: string[]): void {
    const pieces = this._pending;
    const total = this._pendingBytes;
    const scratchLen = this._scratchLen;
    this._pending = [];
    this._pendingBytes = 0;
    this._scratchLen = 0;
    if (pieces.length === 0) {
      this._processSingleLine(this._scratch, 0, scratchLen, events);
    } else {
      this._processPieceLine(pieces, total, events);
    }
  }

  private _processSingleLine(bytes: Uint8Array, lineStart: number, lineEnd: number, events: string[]): void {
    let start = lineStart;
    let end = lineEnd;
    while (start < end && isAsciiWhitespace(bytes[start])) start++;
    while (end > start && isAsciiWhitespace(bytes[end - 1])) end--;

    if (start === end) {
      const event = this._flushEvent();
      if (event !== null) events.push(event);
      return;
    }

    if (bytes[start] >= 0x80) {
      this._processDecodedLine(this._decoder.decode(bytes.subarray(lineStart, lineEnd)), events);
      return;
    }

    if (
      end - start < DATA_PREFIX.length ||
      bytes[start] !== 0x64 ||
      bytes[start + 1] !== 0x61 ||
      bytes[start + 2] !== 0x74 ||
      bytes[start + 3] !== 0x61 ||
      bytes[start + 4] !== 0x3a
    ) return;

    if (bytes[end - 1] >= 0x80) {
      this._processDecodedLine(this._decoder.decode(bytes.subarray(lineStart, lineEnd)), events);
      return;
    }
    let dataStart = start + DATA_PREFIX.length;
    if (dataStart < end && bytes[dataStart] === 0x20) dataStart++;
    this._appendData(this._decoder.decode(bytes.subarray(dataStart, end)));
  }

  private _processPieceLine(pieces: Uint8Array[], total: number, events: string[]): void {
    const [start, end] = this._asciiTrimRange(pieces, total);
    if (start === end) {
      const event = this._flushEvent();
      if (event !== null) events.push(event);
      return;
    }

    if (this._byteAt(pieces, start) >= 0x80) {
      this._processDecodedLine(this._decodeRange(pieces, 0, total), events);
      return;
    }

    if (!this._hasDataPrefix(pieces, start, end)) return;

    if (this._byteAt(pieces, end - 1) >= 0x80) {
      this._processDecodedLine(this._decodeRange(pieces, 0, total), events);
      return;
    }
    let dataStart = start + DATA_PREFIX.length;
    if (dataStart < end && this._byteAt(pieces, dataStart) === 0x20) dataStart++;
    this._appendData(this._decodeRange(pieces, dataStart, end));
  }

  private _processDecodedLine(line: string, events: string[]): void {
    const trimmed = line.trim();
    if (trimmed === '') {
      const event = this._flushEvent();
      if (event !== null) events.push(event);
      return;
    }
    const data = extractData(trimmed);
    if (data !== null) this._appendData(data);
  }

  private _asciiTrimRange(pieces: Uint8Array[], total: number): [number, number] {
    let start = 0;
    leading: for (const piece of pieces) {
      for (let i = 0; i < piece.length; i++) {
        if (!isAsciiWhitespace(piece[i])) break leading;
        start++;
      }
    }

    if (start === total) return [start, start];

    let end = total;
    trailing: for (let i = pieces.length - 1; i >= 0; i--) {
      const piece = pieces[i];
      for (let j = piece.length - 1; j >= 0; j--) {
        if (end <= start || !isAsciiWhitespace(piece[j])) break trailing;
        end--;
      }
    }
    return [start, end];
  }

  private _hasDataPrefix(pieces: Uint8Array[], start: number, end: number): boolean {
    if (end - start < DATA_PREFIX.length) return false;
    for (let i = 0; i < DATA_PREFIX.length; i++) {
      if (this._byteAt(pieces, start + i) !== DATA_PREFIX[i]) return false;
    }
    return true;
  }

  private _byteAt(pieces: Uint8Array[], offset: number): number {
    let base = 0;
    for (const piece of pieces) {
      if (offset < base + piece.length) return piece[offset - base];
      base += piece.length;
    }
    return -1;
  }

  private _decodeRange(pieces: Uint8Array[], start: number, end: number): string {
    if (start >= end) return '';
    const parts: string[] = [];
    let base = 0;
    let runBuffer: ArrayBufferLike | null = null;
    let runStartByte = 0;
    let runEndByte = 0;
    let runEndLogical = 0;

    const flushRun = (stream: boolean): void => {
      if (runBuffer === null) return;
      const bytes = new Uint8Array(runBuffer, runStartByte, runEndByte - runStartByte);
      parts.push(this._decoder.decode(bytes, { stream }));
      runBuffer = null;
    };

    for (const piece of pieces) {
      const next = base + piece.length;
      if (next > start && base < end) {
        const from = Math.max(start - base, 0);
        const to = Math.min(end - base, piece.length);
        if (to > from) {
          const absoluteStart = piece.byteOffset + from;
          const absoluteEnd = piece.byteOffset + to;
          const logicalEnd = base + to;
          if (
            runBuffer === piece.buffer &&
            absoluteStart === runEndByte &&
            base + from === runEndLogical
          ) {
            runEndByte = absoluteEnd;
            runEndLogical = logicalEnd;
          } else {
            flushRun(true);
            runBuffer = piece.buffer;
            runStartByte = absoluteStart;
            runEndByte = absoluteEnd;
            runEndLogical = logicalEnd;
          }
          if (logicalEnd === end) break;
        }
      }
      base = next;
    }
    flushRun(false);
    return parts.length === 1 ? parts[0] : parts.join('');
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

function indexOfNewline(bytes: Uint8Array, start: number): number {
  if (bytes.length - start <= 64) {
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0x0a) return i;
    }
    return -1;
  }
  return bytes.indexOf(0x0a, start);
}

function isAsciiWhitespace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0b || byte === 0x0c || byte === 0x0d;
}

function extractData(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const rest = line.slice(5);
  return rest.startsWith(' ') ? rest.slice(1) : rest;
}
