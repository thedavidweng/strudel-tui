import chalk from 'chalk';
import { Component, wrapTextWithAnsi, visibleWidth } from '@earendil-works/pi-tui';
import { colors } from './theme.js';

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

export class MessageHistory implements Component {
  private _invalidate: (() => void) | null = null;
  private _messages: Message[] = [];
  private _scrollOffset = 0;
  private _streamingIndex = -1;
  private _lineCache: (string[] | null)[] = [];
  private _cachedWidth: (number | null)[] = [];

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  render(width: number, height?: number): string[] {
    const contentWidth = Math.max(10, width - 2);
    const allLines = this._buildAllLines(contentWidth);

    if (!height || height <= 0 || allLines.length <= height) {
      return allLines;
    }

    const end = allLines.length - this._scrollOffset;
    const start = Math.max(0, end - height);
    return allLines.slice(start, end);
  }

  addMessage(msg: Message): void {
    this._messages.push(msg);
    this._lineCache.push(null);
    this._cachedWidth.push(null);
    this._scrollOffset = 0;
    this.invalidate();
  }

  setMessages(msgs: Message[]): void {
    this._messages = msgs.slice();
    this._lineCache = this._messages.map(() => null);
    this._cachedWidth = this._messages.map(() => null);
    this._scrollOffset = 0;
    this.invalidate();
  }

  clear(): void {
    this._messages = [];
    this._lineCache = [];
    this._cachedWidth = [];
    this._scrollOffset = 0;
    this._streamingIndex = -1;
    this.invalidate();
  }

  updateOrAddStreamingMessage(content: string): void {
    if (this._streamingIndex >= 0 && this._streamingIndex < this._messages.length) {
      this._messages[this._streamingIndex] = { type: 'agent', content };
      this._lineCache[this._streamingIndex] = null;
    } else {
      this._streamingIndex = this._messages.length;
      this._messages.push({ type: 'agent', content });
      this._lineCache.push(null);
      this._cachedWidth.push(null);
    }
    this._scrollOffset = 0;
    this.invalidate();
  }

  finalizeStreamingMessage(finalText: string): void {
    if (this._streamingIndex >= 0 && this._streamingIndex < this._messages.length) {
      this._messages[this._streamingIndex] = { type: 'agent', content: finalText };
      this._lineCache[this._streamingIndex] = null;
    } else {
      this._messages.push({ type: 'agent', content: finalText });
      this._lineCache.push(null);
      this._cachedWidth.push(null);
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
    for (let i = this._messages.length - 1; i >= 0; i--) {
      const msg = this._messages[i];
      if (msg.type === 'tool' && msg.pending) {
        msg.content = content;
        msg.pending = false;
        this._lineCache[i] = null;
        this._scrollOffset = 0;
        this.invalidate();
        return;
      }
    }
    this.addMessage({ type: 'tool', content });
  }

  updateOrAddLastToolMessage(content: string): void {
    const lastIndex = this._messages.length - 1;
    const last = this._messages[lastIndex];
    if (last && last.type === 'tool') {
      last.content = content;
      this._lineCache[lastIndex] = null;
    } else {
      this._messages.push({ type: 'tool', content });
      this._lineCache.push(null);
      this._cachedWidth.push(null);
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

  private _buildAllLines(contentWidth: number): string[] {
    if (this._messages.length === 0) {
      return EMPTY_HISTORY;
    }

    const lines: string[] = [];

    for (let index = 0; index < this._messages.length; index++) {
      let messageLines = this._lineCache[index];
      if (!messageLines || this._cachedWidth[index] !== contentWidth) {
        messageLines = this._wrapMessage(this._messages[index]!, contentWidth);
        this._lineCache[index] = messageLines;
        this._cachedWidth[index] = contentWidth;
      }
      for (const line of messageLines) lines.push(line);
    }

    return lines;
  }

  private _wrapMessage(msg: Message, contentWidth: number): string[] {
    const render = TYPE_RENDER[msg.type];
    const maxContentWidth = Math.max(5, contentWidth - render.prefixWidth);
    const wrappedLines = wrapTextWithAnsi(msg.content, maxContentWidth);
    return wrappedLines.map((line, index) =>
      (index === 0 ? render.styledPrefix : render.indent) + render.textColor(line),
    );
  }
}
