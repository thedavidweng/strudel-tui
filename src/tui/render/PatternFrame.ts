import { FrameCache } from './FrameCache.js';

export interface PatternFrameKey {
  width: number;
  height: number;
  playing: boolean;
  editMode: boolean;
  patternRev: number;
  cursorLine: number;
  cursorCol: number;
  scrollOffset: number;
}

export class PatternFrame {
  private readonly _cache = new FrameCache();

  render(key: PatternFrameKey, build: () => string[]): string[] {
    const cacheKey = [
      key.width,
      key.height,
      key.playing,
      key.editMode,
      key.patternRev,
      key.cursorLine,
      key.cursorCol,
      key.scrollOffset,
    ].join('');
    return this._cache.compute(cacheKey, build);
  }

  clear(): void {
    this._cache.clear();
  }
}
