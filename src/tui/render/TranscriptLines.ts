interface WidthCache {
  wrapped: (string[] | null)[];
  counts: number[];
  flat: string[];
  dirtyFrom: number;
}

const WIDTH_CACHE_LIMIT = 4;

export class TranscriptLines<T> {
  private _items: T[] = [];
  private readonly _wrap: (item: T, width: number) => string[];
  private readonly _caches = new Map<number, WidthCache>();

  constructor(wrap: (item: T, width: number) => string[]) {
    this._wrap = wrap;
  }

  get length(): number {
    return this._items.length;
  }

  at(index: number): T | undefined {
    return this._items[index];
  }

  append(item: T): number {
    const index = this._items.length;
    this._items.push(item);
    for (const cache of this._caches.values()) {
      cache.wrapped.push(null);
      cache.counts.push(0);
      cache.dirtyFrom = Math.min(cache.dirtyFrom, index);
    }
    return index;
  }

  updateAt(index: number, item: T): void {
    if (index < 0 || index >= this._items.length) return;
    this._items[index] = item;
    for (const cache of this._caches.values()) {
      cache.wrapped[index] = null;
      cache.dirtyFrom = Math.min(cache.dirtyFrom, index);
    }
  }

  setAll(items: T[]): void {
    this._items = items.slice();
    this._caches.clear();
  }

  clear(): void {
    this._items = [];
    this._caches.clear();
  }

  lines(width: number): string[] {
    let cache = this._caches.get(width);
    if (cache) {
      this._caches.delete(width);
      this._caches.set(width, cache);
    } else {
      cache = {
        wrapped: Array.from({ length: this._items.length }, () => null),
        counts: Array.from({ length: this._items.length }, () => 0),
        flat: [],
        dirtyFrom: 0,
      };
      this._caches.set(width, cache);
      while (this._caches.size > WIDTH_CACHE_LIMIT) {
        const oldest = this._caches.keys().next().value!;
        if (oldest === width) break;
        this._caches.delete(oldest);
      }
    }

    if (cache.dirtyFrom < this._items.length) {
      let prefixLines = 0;
      for (let i = 0; i < cache.dirtyFrom; i++) prefixLines += cache.counts[i]!;

      const tail: string[] = [];
      for (let i = cache.dirtyFrom; i < this._items.length; i++) {
        let lines = cache.wrapped[i];
        if (!lines) {
          lines = this._wrap(this._items[i]!, width);
          cache.wrapped[i] = lines;
        }
        cache.counts[i] = lines.length;
        for (const line of lines) tail.push(line);
      }

      cache.flat.length = prefixLines;
      for (const line of tail) cache.flat.push(line);
      cache.dirtyFrom = this._items.length;
    }

    return cache.flat;
  }
}
