import chalk from 'chalk';
import { Component, visibleWidth, truncateToWidth, decodeKittyPrintable, Key, matchesKey } from '@earendil-works/pi-tui';
import { colors } from './theme.js';
import { PatternFrame } from './render/PatternFrame.js';

const KNOWN_FUNCTIONS = new Set([
  's', 'sound', 'note', 'freq', 'gain', 'pan', 'speed', 'crush',
  'delay', 'reverb', 'lpf', 'hpf', 'bpf', 'vowel', 'shape',
  'room', 'size', 'attack', 'decay', 'sustain', 'release',
  'stack', 'cat', 'seq', 'slow', 'fast', 'rev', 'jux',
  'every', 'sometimes', 'often', 'rarely', 'struct', 'fit',
  'range', 'segment', 'linger', 'ply', 'hush', 'silence',
  'setcps', 'setcpm',
]);

const STYLE_TEXT = chalk.hex(colors.text);
const STYLE_TEXT_MUTED = chalk.hex(colors.textMuted);
const STYLE_STRING = chalk.hex(colors.success);
const STYLE_NUMBER = chalk.hex(colors.warning);
const STYLE_FUNCTION = chalk.hex('#5CCFE6');
const STYLE_BORDER = chalk.hex(colors.border);
const STYLE_TITLE = chalk.hex(colors.primary).bold;
const STYLE_PLAYING = chalk.hex(colors.playing).bold;
const STYLE_STOPPED = chalk.hex(colors.stopped);
const STYLE_MODE = chalk.hex(colors.warning);

const SYNTAX_TOKEN = /(\/\/.*$)|("[^"]*"|'[^']*')|\b(\d+\.?\d*)\b|\b([a-zA-Z_]\w*)(\s*\()/gm;
const HIGHLIGHT_CACHE_LIMIT = 512;
const highlightCache = new Map<string, string>();

function highlightLine(line: string): string {
  const cached = highlightCache.get(line);
  if (cached !== undefined) return cached;

  SYNTAX_TOKEN.lastIndex = 0;
  let result = '';
  let plainStart = 0;
  let match: RegExpExecArray | null;

  while ((match = SYNTAX_TOKEN.exec(line)) !== null) {
    const [raw, comment, quoted, number, fn] = match;
    let tokenEnd = match.index + raw.length;
    let styled: ((s: string) => string) | null = null;

    if (comment !== undefined) styled = STYLE_TEXT_MUTED;
    else if (quoted !== undefined) styled = STYLE_STRING;
    else if (number !== undefined) styled = STYLE_NUMBER;
    else if (fn !== undefined && KNOWN_FUNCTIONS.has(fn)) {
      tokenEnd = match.index + fn.length;
      styled = STYLE_FUNCTION;
    }

    if (styled) {
      if (match.index > plainStart) result += STYLE_TEXT(line.slice(plainStart, match.index));
      result += styled(line.slice(match.index, tokenEnd));
      plainStart = tokenEnd;
    }
  }

  if (plainStart < line.length) result += STYLE_TEXT(line.slice(plainStart));
  if (result === '') result = STYLE_TEXT(line);

  if (highlightCache.size >= HIGHLIGHT_CACHE_LIMIT) {
    const oldest = highlightCache.keys().next().value;
    if (oldest !== undefined) highlightCache.delete(oldest);
  }
  highlightCache.set(line, result);
  return result;
}

export class PatternPanel implements Component {
  private _invalidate: (() => void) | null = null;
  private _pattern = '';
  private _patternLines = [''];
  private _playing = false;

  private _editMode = false;
  private _cursorLine = 0;
  private _cursorCol = 0;
  private _editBuffer: string[] = [];
  private _originalPattern = '';
  private _scrollOffset = 0;
  private _patternRev = 0;
  private readonly _frame = new PatternFrame();

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  render(width: number, height?: number): string[] {
    return this._frame.render({
      width,
      height: height ?? 20,
      playing: this._playing,
      editMode: this._editMode,
      patternRev: this._patternRev,
      cursorLine: this._cursorLine,
      cursorCol: this._cursorCol,
      scrollOffset: this._scrollOffset,
    }, () => this.renderFrame(width, height));
  }

  private renderFrame(width: number, height?: number): string[] {
    const lines: string[] = [];
    const panelWidth = Math.max(20, width);

    const modeLabel = this._editMode ? ' editing ' : '';
    const playingText = this._playing ? ' ▶ playing ' : ' stopped ';
    const playingLabel = (this._playing ? STYLE_PLAYING : STYLE_STOPPED)(playingText);

    const titleText = ' Pattern Editor ';
    const titleVis = visibleWidth(titleText);
    const playingVis = visibleWidth(playingText);
    const modeVis = this._editMode ? visibleWidth(modeLabel) : 0;
    const borderVis = 2;
    const gap = 1;
    const dashCount = Math.max(1, panelWidth - borderVis - titleVis - modeVis - playingVis - gap);
    let topBorder = STYLE_BORDER('┌') + STYLE_TITLE(titleText);
    if (this._editMode) {
      const modeDash = Math.floor(Math.max(0, dashCount - modeVis) / 2);
      topBorder += STYLE_BORDER('─'.repeat(modeDash));
      topBorder += STYLE_MODE(modeLabel);
      topBorder += STYLE_BORDER('─'.repeat(Math.max(0, dashCount - modeDash - modeVis)));
    } else {
      topBorder += STYLE_BORDER('─'.repeat(dashCount));
    }
    topBorder += ' ' + playingLabel + STYLE_BORDER('┐');
    lines.push(topBorder);

    const sourceLines = this._editMode ? this._editBuffer : this._patternLines;
    const patternLines = sourceLines.length === 0 ? [''] : sourceLines;
    const gutterWidth = String(patternLines.length).length;
    const prefixOverhead = gutterWidth + 4;
    const contentMax = Math.max(10, panelWidth - prefixOverhead - 2);

    const helpBarLines = this._editMode ? 1 : 0;
    const availableHeight = Math.max(1, (height ?? 20) - 2 - helpBarLines);

    if (this._editMode) {
      if (this._cursorLine < this._scrollOffset) {
        this._scrollOffset = this._cursorLine;
      } else if (this._cursorLine >= this._scrollOffset + availableHeight) {
        this._scrollOffset = this._cursorLine - availableHeight + 1;
      }
    }

    const startLine = this._editMode ? this._scrollOffset : 0;
    const endLine = this._editMode ? Math.min(patternLines.length, startLine + availableHeight) : patternLines.length;

    if (patternLines.length === 0 || (patternLines.length === 1 && patternLines[0] === '')) {
      const emptyContent = STYLE_TEXT_MUTED(' (no pattern)');
      const pad = Math.max(0, panelWidth - visibleWidth(emptyContent) - 2);
      lines.push(STYLE_BORDER('│') + emptyContent + ' '.repeat(pad) + STYLE_BORDER('│'));
    } else {
      for (let i = startLine; i < endLine; i++) {
        const lineNum = String(i + 1).padStart(gutterWidth, ' ');
        const raw = patternLines[i]!;
        const truncated = raw.length > contentMax ? raw.slice(0, Math.max(0, contentMax - 1)) + '…' : raw;

        const gutterIndicator = this._editMode && i === this._cursorLine ? '>' : ' ';
        const gutter = STYLE_TEXT_MUTED(`${gutterIndicator}${lineNum}`);

        const pipe = STYLE_BORDER(' │ ');

        let highlighted: string;
        if (this._editMode && i === this._cursorLine) {
          highlighted = this.renderLineWithCursor(truncated, contentMax);
        } else {
          highlighted = highlightLine(truncated);
        }

        let content = gutter + pipe + highlighted;
        let contentVis = visibleWidth(content);
        if (contentVis > panelWidth - 2) {
          const maxHighlightWidth = contentMax - (contentVis - visibleWidth(highlighted));
          highlighted = truncateToWidth(highlighted, maxHighlightWidth);
          content = gutter + pipe + highlighted;
          contentVis = visibleWidth(content);
        }
        const pad = Math.max(0, panelWidth - contentVis - 2);
        lines.push(STYLE_BORDER('│') + ' ' + content + ' '.repeat(pad) + STYLE_BORDER('│'));
      }
    }

    if (this._editMode) {
      const helpText = ' ^X Save&Exit ^E Discard ';
      const helpContent = STYLE_TEXT_MUTED(helpText);
      const helpVis = visibleWidth(helpText);
      const helpPad = Math.max(0, panelWidth - helpVis - 2);
      lines.push(STYLE_BORDER('│') + helpContent + ' '.repeat(helpPad) + STYLE_BORDER('│'));
    }

    lines.push(STYLE_BORDER('└' + '─'.repeat(panelWidth - 2) + '┘'));

    return lines;
  }

  setPattern(text: string): void {
    this._pattern = text;
    this._patternLines = text.split('\n');
    this.invalidate();
  }

  setPlaying(playing: boolean): void {
    this._playing = playing;
    this.invalidate();
  }

  enterEditMode(): void {
    this._originalPattern = this._pattern;
    this._editBuffer = this._pattern.split('\n');
    if (this._editBuffer.length === 0) this._editBuffer = [''];
    this._editMode = true;
    this._cursorLine = this._editBuffer.length - 1;
    this._cursorCol = this._editBuffer[this._cursorLine]!.length;
    this._scrollOffset = 0;
    this.invalidate();
  }

  exitEditMode(apply: boolean): string {
    this._editMode = false;
    if (apply) {
      this._pattern = this._editBuffer.join('\n');
    } else {
      this._pattern = this._originalPattern;
    }
    this._patternLines = this._pattern.split('\n');
    this._editBuffer = [];
    this._originalPattern = '';
    this._scrollOffset = 0;
    this.invalidate();
    return this._pattern;
  }

  get editMode(): boolean {
    return this._editMode;
  }

  handleInput(data: string): boolean {
    if (!this._editMode) return false;

    if (matchesKey(data, Key.up)) { this.moveCursor(-1, 0); return true; }
    if (matchesKey(data, Key.down)) { this.moveCursor(1, 0); return true; }
    if (matchesKey(data, Key.left)) { this.moveCursor(0, -1); return true; }
    if (matchesKey(data, Key.right)) { this.moveCursor(0, 1); return true; }

    if (matchesKey(data, Key.home)) { this._cursorCol = 0; this.invalidate(); return true; }
    if (matchesKey(data, Key.end)) { this._cursorCol = this._editBuffer[this._cursorLine]!.length; this.invalidate(); return true; }

    if (matchesKey(data, Key.backspace)) {
      if (this._cursorCol > 0) {
        const line = this._editBuffer[this._cursorLine]!;
        this._editBuffer[this._cursorLine] = line.slice(0, this._cursorCol - 1) + line.slice(this._cursorCol);
        this._cursorCol--;
      } else if (this._cursorLine > 0) {
        const currentLine = this._editBuffer.splice(this._cursorLine, 1)[0]!;
        this._cursorLine--;
        this._cursorCol = this._editBuffer[this._cursorLine]!.length;
        this._editBuffer[this._cursorLine] += currentLine;
      }
      this.invalidate();
      return true;
    }

    if (matchesKey(data, Key.delete)) {
      const line = this._editBuffer[this._cursorLine]!;
      if (this._cursorCol < line.length) {
        this._editBuffer[this._cursorLine] = line.slice(0, this._cursorCol) + line.slice(this._cursorCol + 1);
      } else if (this._cursorLine < this._editBuffer.length - 1) {
        this._editBuffer[this._cursorLine] += this._editBuffer.splice(this._cursorLine + 1, 1)[0]!;
      }
      this.invalidate();
      return true;
    }

    if (matchesKey(data, Key.enter)) {
      const line = this._editBuffer[this._cursorLine]!;
      const before = line.slice(0, this._cursorCol);
      const after = line.slice(this._cursorCol);
      this._editBuffer[this._cursorLine] = before;
      this._editBuffer.splice(this._cursorLine + 1, 0, after);
      this._cursorLine++;
      this._cursorCol = 0;
      this.invalidate();
      return true;
    }

    const ch = decodeKittyPrintable(data) ?? (data.length === 1 && data >= ' ' ? data : null);
    if (ch) {
      const line = this._editBuffer[this._cursorLine]!;
      this._editBuffer[this._cursorLine] = line.slice(0, this._cursorCol) + ch + line.slice(this._cursorCol);
      this._cursorCol++;
      this.invalidate();
      return true;
    }

    return false;
  }

  private moveCursor(dLine: number, dCol: number): void {
    const wasAtEnd = this._cursorCol >= this._editBuffer[this._cursorLine]!.length;
    this._cursorLine = Math.max(0, Math.min(this._editBuffer.length - 1, this._cursorLine + dLine));
    if (dLine !== 0 && wasAtEnd) {
      // Sticky end: if cursor was at end of line, move to end of target line
      this._cursorCol = this._editBuffer[this._cursorLine]!.length;
    } else {
      this._cursorCol = Math.max(0, Math.min(this._editBuffer[this._cursorLine]!.length, this._cursorCol + dCol));
    }
    this.invalidate();
  }

  private renderLineWithCursor(line: string, _maxWidth: number): string {
    const col = Math.min(this._cursorCol, line.length);
    const before = line.slice(0, col);
    const cursorChar = col < line.length ? line[col]! : ' ';
    const after = col < line.length ? line.slice(col + 1) : '';

    const highlightedBefore = highlightLine(before);
    const cursorStyled = chalk.inverse(cursorChar);
    const highlightedAfter = highlightLine(after);

    return highlightedBefore + cursorStyled + highlightedAfter;
  }

  invalidate(): void {
    this._patternRev++;
    this._invalidate?.();
  }
}
