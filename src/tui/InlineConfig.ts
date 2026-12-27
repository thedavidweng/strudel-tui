import chalk from 'chalk';
import { Component, matchesKey, CURSOR_MARKER, visibleWidth } from '@earendil-works/pi-tui';
import { fetchModels } from '../llm/OpenAIClient.js';
import { ConfigWizard, PROVIDERS } from '../config/ConfigWizard.js';
import { colors, BRAILLE_DOTS } from './theme.js';

const styleBorder = chalk.hex(colors.border);
const stylePrimary = chalk.hex(colors.primary);
const stylePrimaryBold = chalk.hex(colors.primary).bold;
const styleText = chalk.hex(colors.text);
const styleTextBold = chalk.hex(colors.text).bold;
const styleTextMuted = chalk.hex(colors.textMuted);
const styleTextDim = chalk.hex(colors.textDim);
const styleWarning = chalk.hex(colors.warning);
const styleSuccess = chalk.hex(colors.success);

const PROVIDER_LABELS = PROVIDERS.map((preset) => preset.label);
const CONFIRM_LABELS = ['Yes, save', 'No, cancel'];
const BORDER_VERTICAL = styleBorder('│');

interface BorderStrings {
  top: string;
  separator: string;
  bottom: string;
}

const borderCache = new Map<number, BorderStrings>();

function borderStrings(width: number): BorderStrings {
  let cached = borderCache.get(width);
  if (!cached) {
    const horizontal = '─'.repeat(width);
    cached = {
      top: styleBorder(`╭${horizontal}╮`),
      separator: styleBorder(`├${horizontal}┤`),
      bottom: styleBorder(`╰${horizontal}╯`),
    };
    if (borderCache.size >= 32) {
      const oldest = borderCache.keys().next().value;
      if (oldest !== undefined) borderCache.delete(oldest);
    }
    borderCache.set(width, cached);
  }
  return cached;
}

type Mode = 'config' | 'provider';

/**
 * Terminal adapter for the pure ConfigWizard state machine: translates key
 * events into wizard actions and renders wizard state. All navigation,
 * editing and saving logic lives in ConfigWizard.
 */
export class InlineConfig implements Component {
  private _invalidate: (() => void) | null = null;
  private readonly _wizard: ConfigWizard;
  private _spinTick = 0;

  constructor(mode: Mode, onClose: (saved: boolean) => void) {
    this._wizard = new ConfigWizard(
      mode,
      { fetchModels },
      () => this.invalidate(),
      onClose,
    );
  }

  /** Test hook: the underlying state machine. */
  get wizard(): ConfigWizard {
    return this._wizard;
  }

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  handleInput(data: string): boolean {
    const w = this._wizard;

    if (matchesKey(data, 'escape')) {
      w.escape();
      return true;
    }

    if (w.step === 'fetching-models') return true;

    if (w.isTextStep) {
      return this._handleTextKeys(data, w);
    }

    if (matchesKey(data, 'up')) {
      w.up();
      return true;
    }
    if (matchesKey(data, 'down')) {
      w.down();
      return true;
    }
    if (matchesKey(data, 'return')) {
      w.enter();
      return true;
    }
    return false;
  }

  private _handleTextKeys(data: string, w: ConfigWizard): boolean {
    if (matchesKey(data, 'return')) {
      w.enter();
      return true;
    }
    if (matchesKey(data, 'left')) {
      w.cursorLeft();
      return true;
    }
    if (matchesKey(data, 'right')) {
      w.cursorRight();
      return true;
    }
    if (matchesKey(data, 'home')) {
      w.cursorHome();
      return true;
    }
    if (matchesKey(data, 'end')) {
      w.cursorEnd();
      return true;
    }
    if (matchesKey(data, 'backspace')) {
      w.backspace();
      return true;
    }
    if (matchesKey(data, 'delete')) {
      w.deleteForward();
      return true;
    }
    if (data.length === 1 && data.charCodeAt(0) >= 32) {
      w.insertChar(data);
      return true;
    }
    return false;
  }

  render(width: number, _height?: number): string[] {
    this._spinTick++;
    const w = this._wizard;

    const lines: string[] = [];
    const panelWidth = Math.min(width - 2, 60);
    const contentWidth = panelWidth;

    const borders = borderStrings(panelWidth);
    lines.push(borders.top);

    const title = w.mode === 'provider' ? 'Switch Provider' : 'AI Configuration';
    const escHint = '(esc to cancel)';
    const headerContent = stylePrimaryBold(` ${title} `) + styleTextDim(escHint);
    lines.push(this._borderLine(headerContent, contentWidth));

    lines.push(borders.separator);

    if (w.step === 'select-model' && w.fetchError) {
      lines.push(this._borderLine(styleWarning(` ${w.fetchError}`), contentWidth));
      lines.push(this._borderLine('', contentWidth));
    }

    switch (w.step) {
      case 'provider':
        this._renderSelectableList(
          lines,
          contentWidth,
          ' Select an AI provider:',
          PROVIDER_LABELS,
          ' Arrow keys to navigate, Enter to select',
        );
        break;
      case 'api-key':
        this._renderTextInput(lines, contentWidth, 'API key', w.apiKey, true);
        break;
      case 'base-url':
        this._renderTextInput(lines, contentWidth, 'Base URL', w.baseUrl, false);
        break;
      case 'fetching-models':
        this._renderFetching(lines, contentWidth);
        break;
      case 'select-model':
        if (w.models.length > 0) {
          this._renderSelectableList(
            lines,
            contentWidth,
            ` Select a model (${w.models.length} available):`,
            w.modelLabels,
            ' Arrow keys to browse, Enter to select',
          );
        } else {
          this._renderTextInput(lines, contentWidth, 'Model', w.model, false);
        }
        break;
      case 'confirm':
        this._renderConfirm(lines, contentWidth);
        break;
    }

    lines.push(borders.bottom);

    return lines;
  }

  private _styledLabelCache: { source: readonly string[] | null; styled: string[] } = { source: null, styled: [] };

  /**
   * Styled unselected labels depend only on the label text, so they are
   * cached by source-array identity: with 1,000 models a render restyles
   * only the one selected row instead of every visible row.
   */
  private _styledUnselected(items: readonly string[], i: number): string {
    if (this._styledLabelCache.source !== items) {
      this._styledLabelCache = { source: items, styled: [] };
    }
    const cache = this._styledLabelCache.styled;
    if (cache[i] === undefined) {
      cache[i] = styleTextMuted(' ') + styleText(` ${items[i]}`);
    }
    return cache[i]!;
  }

  private _renderSelectableList(lines: string[], cw: number, title: string, items: readonly string[], hint: string): void {
    if (title) {
      lines.push(this._borderLine(styleText(title), cw));
      lines.push(this._borderLine('', cw));
    }

    const selectedIndex = this._wizard.selectedIndex;
    const maxVisible = Math.min(items.length, 10);
    const scrollOffset = Math.max(0, selectedIndex - maxVisible + 1);

    for (let i = scrollOffset; i < Math.min(items.length, scrollOffset + maxVisible); i++) {
      if (i === selectedIndex) {
        const indicator = stylePrimary('▸');
        const label = stylePrimaryBold(` ${items[i]}`);
        lines.push(this._borderLine(indicator + label, cw));
      } else {
        lines.push(this._borderLine(this._styledUnselected(items, i), cw));
      }
    }

    if (hint) {
      lines.push(this._borderLine('', cw));
      lines.push(this._borderLine(styleTextMuted(hint), cw));
    }
  }

  private _renderTextInput(lines: string[], cw: number, label: string, value: string, masked: boolean): void {
    const w = this._wizard;
    const providerLabel = w.provider?.label ?? '';
    lines.push(this._borderLine(styleText(` Enter ${label} for ${providerLabel}:`), cw));
    lines.push(this._borderLine('', cw));

    const display = masked ? '*'.repeat(value.length) : value;
    const before = display.slice(0, w.cursorPos);
    const after = display.slice(w.cursorPos);
    const inputLine = styleTextDim(` ${label}: `) + styleText(before) + CURSOR_MARKER + styleText(after);
    lines.push(this._borderLine(inputLine, cw));

    lines.push(this._borderLine('', cw));
    const hint = w.step === 'api-key'
      ? ' Press Enter to continue'
      : ` Example: ${w.provider?.model || 'gpt-4o'}`;
    lines.push(this._borderLine(styleTextMuted(hint), cw));
  }

  private _renderFetching(lines: string[], cw: number): void {
    const frame = BRAILLE_DOTS[this._spinTick % BRAILLE_DOTS.length]!;
    const spinnerLine = stylePrimary(` ${frame} `) + styleText(` Fetching models from ${this._wizard.baseUrl}`);
    lines.push(this._borderLine(spinnerLine, cw));
  }

  private _renderConfirm(lines: string[], cw: number): void {
    const w = this._wizard;
    lines.push(this._borderLine(styleTextBold(' Configuration summary:'), cw));
    lines.push(this._borderLine('', cw));
    lines.push(this._borderLine(styleText('  Provider:  ') + stylePrimary(w.provider?.label ?? ''), cw));
    lines.push(this._borderLine(styleText('  API Key:   ') + styleWarning(w.maskedApiKey()), cw));
    lines.push(this._borderLine(styleText('  Base URL:  ') + styleSuccess(w.baseUrl), cw));
    lines.push(this._borderLine(styleText('  Model:     ') + styleSuccess(w.model), cw));
    lines.push(this._borderLine('', cw));
    lines.push(this._borderLine(styleText(' Save this configuration?'), cw));
    lines.push(this._borderLine('', cw));

    this._renderSelectableList(lines, cw, '', CONFIRM_LABELS, '');
  }

  private _borderLine(content: string, contentWidth: number): string {
    const pad = Math.max(0, contentWidth - visibleWidth(content));
    return BORDER_VERTICAL + content + ' '.repeat(pad) + BORDER_VERTICAL;
  }

  invalidate(): void {
    this._invalidate?.();
  }
}
