/**
 * Piece-list text accumulator.
 *
 * Replaces `acc += delta` hot loops: deltas are pushed onto a list in O(1)
 * and concatenated once when the final string is read, instead of copying the
 * whole accumulated string on every delta.
 */
export class TextAssembler {
  private _parts: string[] = [];
  private _length = 0;

  push(delta: string): void {
    if (!delta) return;
    this._parts.push(delta);
    this._length += delta.length;
  }

  get length(): number {
    return this._length;
  }

  get empty(): boolean {
    return this._length === 0;
  }

  text(): string {
    if (this._parts.length === 0) return '';
    if (this._parts.length === 1) return this._parts[0];
    return this._parts.join('');
  }
}
