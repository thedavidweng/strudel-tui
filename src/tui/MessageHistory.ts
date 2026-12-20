import chalk from 'chalk';
import { Component, wrapTextWithAnsi, visibleWidth } from '@earendil-works/pi-tui';
import { colors } from './theme.js';
import { TranscriptLines } from './render/TranscriptLines.js';

export type MessageType = 'user' | 'agent' | 'system' | 'error' | 'tool';

export interface Message {
  type: MessageType;
  content: string;
  timestamp?: number;
  /** A tool call still waiting for its result. */
  pending?: boolean;
}

const TYPE_STYLE: Record<MessageType, { symbol: string; color: (s: string) => string }> = {
  user:   { symbol: '▸', color: chalk.hex(colors.roleUser) },
  agent:  { symbol: '◆', color: chalk.hex(colors.text) },
  system: { symbol: '·', color: chalk.hex(colors.textMuted) },
  error:  { symbol: '✗', color: chalk.hex(colors.error) },
  tool:   { symbol: '·', color: chalk.hex(colors.roleTool) },
};

const SYSTEM_TEXT_COLOR = chalk.hex(colors.textDim);
const DEFAULT_TEXT_COLOR = chalk.hex(colors.text);
const EMPTY_HISTORY = [chalk.hex(colors.textMuted)('  No messages yet')];

function makeTypeRender(type: MessageType) {
  const style = TYPE_STYLE[type];
  const prefix = ` ${style.symbol} `;
  const prefixWidth = visibleWidth(prefix);
  return {
    prefixWidth,
    styledPrefix: style.color(prefix),
    indent: ' '.repeat(prefixWidth),
    textColor: type === 'system' ? SYSTEM_TEXT_COLOR : DEFAULT_TEXT_COLOR,
  };
}

const TYPE_RENDER: Record<MessageType, ReturnType<typeof makeTypeRender>> = {
  user: makeTypeRender('user'),
  agent: makeTypeRender('agent'),
  system: makeTypeRender('system'),
  error: makeTypeRender('error'),
  tool: makeTypeRender('tool'),
};

interface StreamWrapState {
  content: string;
  width: number;
  rawLines: string[];
  tailSrc: string;
  tailLen: number;
}

let streamWrap: StreamWrapState | null = null;

function isSimpleText(text: string): boolean {
  return !text.includes('\x1b') && !text.includes('\n') && !text.includes('\r');
}

function splitTailSource(src: string, lastLine: string): string | null {
  if (lastLine.length === 0) return null;
  let end = src.length;
  while (end > 0 && /\s/.test(src[end - 1]!)) end--;
  const base = src.slice(0, end);
  if (!base.endsWith(lastLine)) return null;
  const pos = end - lastLine.length;
  if (pos > 0 && !/\s/.test(src[pos - 1]!)) return null;
  return src.slice(pos);
}

function wrapContentRaw(content: string, width: number): string[] {
  const prev = streamWrap;
  let prefix: string[] = [];
  let tailLines: string[];
  let regionSrc: string;

  let extensionDelta: string | null = null;
  if (prev && prev.width === width && isSimpleText(content)) {
    if (content.length > prev.content.length && content.startsWith(prev.content)) {
      extensionDelta = prev.tailSrc + content.slice(prev.content.length);
    } else if (prev.content.length >= 1) {
      // Streaming renderers often append a trailing cursor (e.g. '▌') that is
      // overwritten by the next chunk: tolerate one trailing cursor char.
      const base = prev.content.slice(0, -1);
      const cursor = prev.content[prev.content.length - 1]!;
      if (
        content.length > base.length &&
        content.startsWith(base) &&
        prev.tailSrc.endsWith(cursor)
      ) {
        extensionDelta = prev.tailSrc.slice(0, -1) + content.slice(base.length);
      }
    }
  }

  if (prev && extensionDelta !== null) {
    const committed = prev.rawLines.length - prev.tailLen;
    prefix = committed > 0 ? prev.rawLines.slice(0, committed) : [];
    regionSrc = extensionDelta;
    tailLines = wrapTextWithAnsi(regionSrc, width);
    if (prefix.length > 0) {
      tailLines = tailLines.map((line) => line.trimEnd());
    }
  } else {
    regionSrc = content;
    tailLines = wrapTextWithAnsi(content, width);
  }

  const rawLines = prefix.concat(tailLines);
  const lastLine = tailLines[tailLines.length - 1]!;
  let tailSrc = regionSrc;
  let tailLen = tailLines.length;
  if (isSimpleText(content)) {
    const tight = splitTailSource(regionSrc, lastLine);
    if (tight !== null) {
      tailSrc = tight;
      tailLen = 1;
    }
  }
  streamWrap = { content, width, rawLines, tailSrc, tailLen };
  return rawLines;
}

function wrapMessage(msg: Message, contentWidth: number): string[] {
  const render = TYPE_RENDER[msg.type];
  const maxContentWidth = Math.max(5, contentWidth - render.prefixWidth);
  const wrappedLines = wrapContentRaw(msg.content, maxContentWidth);
  return wrappedLines.map((line, index) =>
    (index === 0 ? render.styledPrefix : render.indent) + render.textColor(line),
  );
}

export class MessageHistory implements Component {
  private _invalidate: (() => void) | null = null;
  private readonly _transcript = new TranscriptLines<Message>(wrapMessage);
  private _scrollOffset = 0;
  private _streamingIndex = -1;

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  render(width: number, height?: number): string[] {
    const contentWidth = Math.max(10, width - 2);
    if (this._transcript.length === 0) {
      return EMPTY_HISTORY;
    }

    const allLines = this._transcript.lines(contentWidth);

    if (!height || height <= 0 || allLines.length <= height) {
      return allLines.slice();
    }

    const end = allLines.length - this._scrollOffset;
    const start = Math.max(0, end - height);
    return allLines.slice(start, end);
  }

  addMessage(msg: Message): void {
    this._transcript.append(msg);
    this._scrollOffset = 0;
    this.invalidate();
  }

  setMessages(msgs: Message[]): void {
    this._transcript.setAll(msgs);
    this._scrollOffset = 0;
    this.invalidate();
  }

  clear(): void {
    this._transcript.clear();
    this._scrollOffset = 0;
    this._streamingIndex = -1;
    this.invalidate();
  }

  updateOrAddStreamingMessage(content: string): void {
    if (this._streamingIndex >= 0 && this._streamingIndex < this._transcript.length) {
      this._transcript.updateAt(this._streamingIndex, { type: 'agent', content });
    } else {
      this._streamingIndex = this._transcript.length;
      this._transcript.append({ type: 'agent', content });
    }
    this._scrollOffset = 0;
    this.invalidate();
  }

  finalizeStreamingMessage(finalText: string): void {
    if (this._streamingIndex >= 0 && this._streamingIndex < this._transcript.length) {
      this._transcript.updateAt(this._streamingIndex, { type: 'agent', content: finalText });
    } else {
      this._transcript.append({ type: 'agent', content: finalText });
    }
    this._streamingIndex = -1;
    this._scrollOffset = 0;
    this.invalidate();
  }

  /**
   * Replace the newest tool call still waiting for its result, even when other
   * messages (such as a backend log line) were added after it. Appends when no
   * call is pending.
   */
  resolvePendingToolMessage(content: string): void {
    for (let i = this._transcript.length - 1; i >= 0; i--) {
      const msg = this._transcript.at(i)!;
      if (msg.type === 'tool' && msg.pending) {
        this._transcript.updateAt(i, { ...msg, content, pending: false });
        this._scrollOffset = 0;
        this.invalidate();
        return;
      }
    }
    this.addMessage({ type: 'tool', content });
  }

  updateOrAddLastToolMessage(content: string): void {
    const lastIndex = this._transcript.length - 1;
    const last = this._transcript.at(lastIndex);
    if (last && last.type === 'tool') {
      this._transcript.updateAt(lastIndex, { ...last, content });
    } else {
      this._transcript.append({ type: 'tool', content });
    }
    this._scrollOffset = 0;
    this.invalidate();
  }

  scrollUp(lines = 3): void {
    this._scrollOffset += lines;
    this.invalidate();
  }

  scrollDown(lines = 3): void {
    this._scrollOffset = Math.max(0, this._scrollOffset - lines);
    this.invalidate();
  }

  invalidate(): void {
    this._invalidate?.();
  }
}
