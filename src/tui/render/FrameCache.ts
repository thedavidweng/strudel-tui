export class FrameCache {
  private _key: string | null = null;
  private _frame: string[] | null = null;

  lookup(key: string): string[] | null {
    if (key === this._key && this._frame) {
      return this._frame.slice();
    }
    return null;
  }

  store(key: string, frame: string[]): string[] {
    this._key = key;
    this._frame = frame.slice();
    return frame;
  }

  compute(key: string, build: () => string[]): string[] {
    const hit = this.lookup(key);
    if (hit) return hit;
    return this.store(key, build());
  }

  clear(): void {
    this._key = null;
    this._frame = null;
  }
}
