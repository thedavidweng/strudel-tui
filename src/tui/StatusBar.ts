import chalk from 'chalk';
import { Component, visibleWidth, truncateToWidth } from '@earendil-works/pi-tui';
import { colors, BRAILLE_DOTS } from './theme.js';
import { FrameCache } from './render/FrameCache.js';
import { VERSION } from '../version.js';

const TOOLBAR_TIPS: string[] = [
  'Send /help for all commands',
  'ctrl+p play/stop · ctrl+s save',
  'ctrl+e edit the pattern in place',
  '/make <desc> to generate a pattern',
  '/edit <instruction> to modify pattern',
  '/config to set up AI provider',
  '/undo · /redo to navigate history',
  '/load <file> to load a pattern file',
  'ctrl+l to clear chat history',
];

// The status line already says when no model is set, so these only add what it does not.
const SETUP_TIPS: string[] = [
  'Supported: OpenAI · DeepSeek · Moonshot · Qwen · OpenRouter',
  ...TOOLBAR_TIPS,
];

const TIP_INTERVAL_MS = 10_000;
const STYLE_TITLE = chalk.hex(colors.primary).bold;
const STYLE_TIP = chalk.hex(colors.textMuted);
const STYLE_SEPARATOR = chalk.hex(colors.textMuted)('  ·  ');
const STYLE_BPM = chalk.hex(colors.bpm);
const STYLE_PATTERN = chalk.hex(colors.pattern);
const STYLE_MODE_KEYWORD = chalk.hex(colors.textMuted);
const STYLE_MODEL = chalk.hex(colors.textDim);
const STYLE_MODEL_MISSING = chalk.hex(colors.warning);
const STYLE_BORDER = chalk.hex(colors.border);
const STYLE_PLAYING = chalk.hex(colors.playing).bold;
const STYLE_STOPPED = chalk.hex(colors.stopped);
const STYLE_SPINNER = chalk.hex(colors.primary);
const TITLE = `strudel-tui v${VERSION}`;
const STYLED_TITLE = STYLE_TITLE(TITLE);
const TITLE_WIDTH = visibleWidth(TITLE);

export interface StatusBarProps {
  playing: boolean;
  bpm: number;
  patternName: string;
  mode: 'llm' | 'keyword';
  streaming?: boolean;
  model?: string;
}

export class StatusBar implements Component {
  private _invalidate: (() => void) | null = null;
  private _props: StatusBarProps;
  private _spinTick = 0;
  private _tipIdx = 0;
  private _lastTipTime = Date.now();
  private readonly _frameCache = new FrameCache();

  constructor(props: StatusBarProps) {
    this._props = { streaming: false, ...props };
  }

  update(props: Partial<StatusBarProps>): void {
    Object.assign(this._props, props);
    this.invalidate();
  }

  invalidate(): void {
    this._invalidate?.();
  }

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  render(width: number): string[] {
    const { playing, bpm, patternName, mode, streaming, model } = this._props;

    if (streaming) {
      this._spinTick++;
    }

    const now = Date.now();
    if (now - this._lastTipTime >= TIP_INTERVAL_MS) {
      this._tipIdx++;
      this._lastTipTime = now;
    }

    const cacheKey = [
      width,
      playing,
      bpm,
      patternName,
      mode,
      streaming,
      model,
      this._spinTick,
      this._tipIdx,
    ].join('\u001f');
    const cached = this._frameCache.lookup(cacheKey);
    if (cached) return cached;

    const isConfigured = mode === 'llm';
    const tips = isConfigured ? TOOLBAR_TIPS : SETUP_TIPS;
    const tip = tips[this._tipIdx % tips.length]!;

    const styledTip = STYLE_TIP(tip);
    const tipVis = visibleWidth(tip);
    const gap = Math.max(2, width - TITLE_WIDTH - tipVis);
    const line1Raw = STYLED_TITLE + ' '.repeat(gap) + styledTip;
    const line1 = truncateToWidth(line1Raw, width);

    const stateLabel = playing ? 'Playing' : 'Stopped';
    // The spinner holds the label's width so the rest of the line does not jump.
    const stateStyled = streaming
      ? STYLE_SPINNER(BRAILLE_DOTS[this._spinTick % BRAILLE_DOTS.length]!) + ' '.repeat(stateLabel.length - 1)
      : (playing ? STYLE_PLAYING : STYLE_STOPPED)(stateLabel);

    // Only the exception is labelled: with AI on, the model name says enough.
    const modeStyled = isConfigured ? '' : STYLE_MODE_KEYWORD('AI off') + STYLE_SEPARATOR;

    const modelText = (isConfigured && model)
      ? STYLE_MODEL(model)
      : STYLE_MODEL_MISSING('model not set — /config');

    const line2Raw = stateStyled + STYLE_SEPARATOR + STYLE_BPM(`${bpm} BPM`) + STYLE_SEPARATOR + STYLE_PATTERN(patternName) + STYLE_SEPARATOR + modeStyled + modelText;
    const line2 = truncateToWidth(line2Raw, width);

    const line3 = STYLE_BORDER('─'.repeat(width));

    return this._frameCache.store(cacheKey, [line1, line2, line3]);
  }
}
