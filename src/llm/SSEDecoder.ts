/**
 * Incremental SSE byte decoder.
 *
 * Pure, synchronous, transport-agnostic: feed bytes with `push`, receive the
 * payloads of any events completed by that push. `flush` drains the decoder at
 * end-of-stream.
 *
 * Internally the input is kept as a piece list of byte segments: incoming
 * chunks are memcpy'd into large staging pieces, so parsing never concatenates
 * the whole buffer, each byte is scanned for newlines exactly once, and almost
 * every line is extracted contiguously from a single piece no matter how
 * small the transport chunks were. Newlines are scanned in raw bytes — 0x0A
 * never appears inside a multi-byte UTF-8 sequence — so scanning needs no
 * decoding, and multi-byte characters split across chunks are contiguous by
 * the time a line is decoded. Text decoding happens once per non-blank
 * completed line rather than once per transport chunk, so parsing stays
 * linear in input size even for large events delivered in tiny fragments.
 */
const PIECE_SIZE = 16 * 1024;

export class SSEDecoder {
  private _decoder = new TextDecoder();
  // Sealed pieces followed by one open piece. A piece's valid length is its
  // backing length for sealed pieces and _writeLen for the open piece.
  private _pieces: Uint8Array[] = [];
  private _writeLen = 0;
  // The current line starts at (_lineStartPiece, _lineStartByte); everything
  // before it is consumed. Scanning has covered everything before
  // (_scanPiece, _scanByte).
  private _lineStartPiece = 0;
  private _lineStartByte = 0;
  private _scanPiece = 0;
  private _scanByte = 0;
  private _firstData: string | null = null;
  private _dataLines: string[] | null = null;

  /** Feed a chunk of bytes; returns payloads of events completed by it. */
  push(bytes: Uint8Array): string[] {
    let events: string[] | null = null;
    let offset = 0;
    while (offset < bytes.length) {
      if (this._pieces.length === 0 || this._writeLen === PIECE_SIZE) {
        this._pieces.push(new Uint8Array(PIECE_SIZE));
        this._writeLen = 0;
      }
      const piece = this._pieces[this._pieces.length - 1];
      const n = Math.min(PIECE_SIZE - this._writeLen, bytes.length - offset);
      if (n <= 64) {
        for (let j = 0; j < n; j++) piece[this._writeLen + j] = bytes[offset + j];
      } else {
        piece.set(bytes.subarray(offset, offset + n), this._writeLen);
      }
      this._writeLen += n;
      offset += n;
      const found = this._scan();
      if (found.length > 0) (events ??= []).push(...found);
    }
    return events ?? [];
  }

  /** Signal end-of-stream; returns any events completed by the trailing input. */
  flush(): string[] {
    const events = this._scan();
    if (this._pieces.length > 0) {
      const rest = stripCr(this._takeLine(this._pieces.length - 1, this._writeLen));
      if (rest.trim() !== '') {
        const data = extractData(rest.trim());
        if (data !== null) this._appendData(data);
      }
    }
    const event = this._flushEvent();
    if (event !== null) events.push(event);
    this._pieces = [];
    this._writeLen = 0;
    this._lineStartPiece = 0;
    this._lineStartByte = 0;
    this._scanPiece = 0;
    this._scanByte = 0;
    return events;
  }

  private _pieceLen(index: number): number {
    return index === this._pieces.length - 1 ? this._writeLen : this._pieces[index].length;
  }

  private _scan(): string[] {
    const events: string[] = [];
    while (this._scanPiece < this._pieces.length) {
      const len = this._pieceLen(this._scanPiece);
      if (this._scanByte >= len) {
        // The open piece is scanned only up to the write cursor; a sealed
        // piece is done for good.
        if (this._scanPiece === this._pieces.length - 1) break;
        this._scanPiece++;
        this._scanByte = 0;
        continue;
      }
      const piece = this._pieces[this._scanPiece];
      let nlIdx = -1;
      const scanLen = len - this._scanByte;
      if (scanLen <= 64) {
        for (let j = this._scanByte; j < len; j++) {
          if (piece[j] === 0x0a) { nlIdx = j; break; }
        }
      } else {
        const rel = piece.subarray(this._scanByte, len).indexOf(0x0a);
        if (rel >= 0) nlIdx = this._scanByte + rel;
      }
      if (nlIdx < 0) {
        // Scanned input is immutable within a sealed piece; within the open
        // piece the scan resumes at the write cursor's previous position,
        // which indexOf already covered.
        this._scanByte = len;
        if (this._scanPiece !== this._pieces.length - 1) {
          this._scanPiece++;
          this._scanByte = 0;
        }
        continue;
      }
      // A newline byte never appears inside a multi-byte sequence, so
      // everything up to it is whole characters.
      if (this._lineIsBlank(this._scanPiece, nlIdx)) {
        const event = this._flushEvent();
        if (event !== null) events.push(event);
      } else {
        const line = stripCr(this._takeLine(this._scanPiece, nlIdx));
        const trimmedLine = line.trim();
        if (trimmedLine === '') {
          const event = this._flushEvent();
          if (event !== null) events.push(event);
        } else {
          const data = extractData(trimmedLine);
          if (data !== null) this._appendData(data);
        }
      }
      this._lineStartPiece = this._scanPiece;
      this._lineStartByte = nlIdx + 1;
      this._scanByte = nlIdx + 1;
    }
    this._compact();
    return events;
  }

  /**
   * Byte-level blank check for the current line up to (piece, byte): true
   * when every byte is ASCII whitespace, which exactly matches
   * `line.trim() === ''` for ASCII-only lines. Lines containing any other
   * byte return false and are decoded, where the string trim check preserves
   * Unicode whitespace parity.
   */
  private _lineIsBlank(endPiece: number, endByte: number): boolean {
    for (let i = this._lineStartPiece; i <= endPiece; i++) {
      const piece = this._pieces[i];
      const from = i === this._lineStartPiece ? this._lineStartByte : 0;
      const to = i === endPiece ? endByte : this._pieceLen(i);
      for (let j = from; j < to; j++) {
        const b = piece[j];
        if (b !== 0x20 && b !== 0x09 && b !== 0x0b && b !== 0x0c && b !== 0x0d) return false;
      }
    }
    return true;
  }

  /**
   * Extract and decode the text from the current line start up to
   * (piece, byte). Multi-byte UTF-8 sequences split across transport chunks
   * are contiguous within a piece (or concatenated across pieces) before
   * decoding, so they decode exactly as a streaming decoder would decode
   * them.
   */
  private _takeLine(endPiece: number, endByte: number): string {
    const startPiece = this._lineStartPiece;
    const startByte = this._lineStartByte;
    if (startPiece === endPiece) {
      const piece = this._pieces[startPiece];
      if (!piece) return '';
      return this._decoder.decode(piece.subarray(startByte, endByte));
    }
    let length = this._pieceLen(startPiece) - startByte;
    for (let i = startPiece + 1; i < endPiece; i++) length += this._pieceLen(i);
    length += endByte;
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (let i = startPiece; i <= endPiece; i++) {
      const piece = this._pieces[i];
      const from = i === startPiece ? startByte : 0;
      const to = i === endPiece ? endByte : this._pieceLen(i);
      bytes.set(piece.subarray(from, to), offset);
      offset += to - from;
    }
    return this._decoder.decode(bytes.subarray(0, offset));
  }

  /** Drop fully consumed sealed pieces once enough have accumulated. */
  private _compact(): void {
    if (this._lineStartPiece < 8) return;
    this._pieces = this._pieces.slice(this._lineStartPiece);
    this._scanPiece -= this._lineStartPiece;
    this._lineStartPiece = 0;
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
