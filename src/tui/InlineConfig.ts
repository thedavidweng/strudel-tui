import chalk from 'chalk';
import { Component, matchesKey, CURSOR_MARKER, visibleWidth } from '@earendil-works/pi-tui';
import { ConfigManager, type StrudelConfig } from '../config/ConfigManager.js';
import { fetchModels, type ModelInfo } from '../llm/OpenAIClient.js';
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

interface ProviderPreset {
  label: string;
  value: string;
  baseUrl: string;
  model: string;
}

const PROVIDERS: ProviderPreset[] = [
  { label: 'OpenAI', value: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: 'DeepSeek', value: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'Moonshot (Kimi)', value: 'moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-auto' },
  { label: 'Zhipu (GLM)', value: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { label: 'Qwen (Tongyi)', value: 'qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-turbo' },
  { label: 'OpenRouter', value: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o' },
  { label: 'Custom (OpenAI Compatible)', value: 'custom', baseUrl: '', model: '' },
];

type ConfigStep = 'provider' | 'api-key' | 'base-url' | 'fetching-models' | 'select-model' | 'confirm';
type Mode = 'config' | 'provider';

export class InlineConfig implements Component {
  private _invalidate: (() => void) | null = null;
  private _mode: Mode;
  private _onClose: (saved: boolean) => void;

  private _step: ConfigStep = 'provider';
  private _provider: ProviderPreset | null = null;
  private _apiKey = '';
  private _baseUrl = '';
  private _model = '';
  private _models: ModelInfo[] = [];
  private _fetchError: string | null = null;

  private _selectedIndex = 0;
  private _cursorPos = 0;
  private _spinTick = 0;

  constructor(mode: Mode, onClose: (saved: boolean) => void) {
    this._mode = mode;
    this._onClose = onClose;
  }

  setInvalidate(fn: () => void): void {
    this._invalidate = fn;
  }

  handleInput(data: string): boolean {
    if (matchesKey(data, 'escape')) {
      this._onClose(false);
      return true;
    }

    if (this._step === 'fetching-models') return true;

    switch (this._step) {
      case 'provider':
        return this._handleListInput(data, PROVIDERS.length, (idx) => {
          this._selectProvider(PROVIDERS[idx]!);
        });

      case 'api-key':
        return this._handleTextInput(data, (value) => {
          this._apiKey = value;
          if (this._provider?.value === 'custom') {
            this._step = 'base-url';
            this._cursorPos = this._baseUrl.length;
          } else {
            this._startModelFetch();
          }
          this._selectedIndex = 0;
          this.invalidate();
        });

      case 'base-url':
        return this._handleTextInput(data, (value) => {
          this._baseUrl = value;
          this._startModelFetch();
          this._selectedIndex = 0;
          this.invalidate();
        });

      case 'select-model':
        if (this._models.length > 0) {
          return this._handleListInput(data, this._models.length, (idx) => {
            this._model = this._models[idx]!.id;
            this._step = 'confirm';
            this._selectedIndex = 0;
            this.invalidate();
          });
        }
        return this._handleTextInput(data, (value) => {
          this._model = value;
          this._step = 'confirm';
          this._selectedIndex = 0;
          this.invalidate();
        });

      case 'confirm':
        return this._handleListInput(data, 2, (idx) => {
          if (idx === 0) {
            this._onClose(this._saveConfig([
              ['apiKey', this._apiKey],
              ['baseUrl', this._baseUrl],
              ['model', this._model],
            ]));
          } else {
            this._onClose(false);
          }
        });
    }
  }

  render(width: number, _height?: number): string[] {
    this._spinTick++;

    const lines: string[] = [];
    const panelWidth = Math.min(width - 2, 60);
    const contentWidth = panelWidth;

    lines.push(styleBorder('╭' + '─'.repeat(panelWidth) + '╮'));

    const title = this._mode === 'provider' ? 'Switch Provider' : 'AI Configuration';
    const escHint = '(esc to cancel)';
    const headerContent = stylePrimaryBold(` ${title} `) + styleTextDim(escHint);
    lines.push(this._borderLine(headerContent, contentWidth));

    lines.push(styleBorder('├' + '─'.repeat(panelWidth) + '┤'));

    if (this._step === 'select-model' && this._fetchError) {
      lines.push(this._borderLine(styleWarning(` ${this._fetchError}`), contentWidth));
      lines.push(this._borderLine('', contentWidth));
    }

    switch (this._step) {
      case 'provider':
        this._renderProviderList(lines, contentWidth);
        break;
      case 'api-key':
        this._renderTextInput(lines, contentWidth, 'API key', this._apiKey, true);
        break;
      case 'base-url':
        this._renderTextInput(lines, contentWidth, 'Base URL', this._baseUrl, false);
        break;
      case 'fetching-models':
        this._renderFetching(lines, contentWidth);
        break;
      case 'select-model':
        if (this._models.length > 0) {
          this._renderModelList(lines, contentWidth);
        } else {
          this._renderTextInput(lines, contentWidth, 'Model', this._model, false);
        }
        break;
      case 'confirm':
        this._renderConfirm(lines, contentWidth);
        break;
    }

    lines.push(styleBorder('╰' + '─'.repeat(panelWidth) + '╯'));

    return lines;
  }

  private _handleListInput(data: string, itemCount: number, onConfirm: (index: number) => void): boolean {
    if (matchesKey(data, 'up')) {
      this._selectedIndex = (this._selectedIndex - 1 + itemCount) % itemCount;
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'down')) {
      this._selectedIndex = (this._selectedIndex + 1) % itemCount;
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'return')) {
      onConfirm(this._selectedIndex);
      return true;
    }
    return false;
  }

  private _handleTextInput(data: string, onSubmit: (value: string) => void): boolean {
    if (matchesKey(data, 'return')) {
      onSubmit(this._getInputValue());
      return true;
    }
    if (matchesKey(data, 'left')) {
      this._cursorPos = Math.max(0, this._cursorPos - 1);
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'right')) {
      this._cursorPos = Math.min(this._getInputValue().length, this._cursorPos + 1);
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'home')) {
      this._cursorPos = 0;
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'end')) {
      this._cursorPos = this._getInputValue().length;
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'backspace')) {
      const val = this._getInputValue();
      if (this._cursorPos > 0) {
        this._setInputValue(val.slice(0, this._cursorPos - 1) + val.slice(this._cursorPos));
        this._cursorPos--;
      }
      this.invalidate();
      return true;
    }
    if (matchesKey(data, 'delete')) {
      const val = this._getInputValue();
      if (this._cursorPos < val.length) {
        this._setInputValue(val.slice(0, this._cursorPos) + val.slice(this._cursorPos + 1));
      }
      this.invalidate();
      return true;
    }

    if (data.length === 1 && data.charCodeAt(0) >= 32) {
      const val = this._getInputValue();
      this._setInputValue(val.slice(0, this._cursorPos) + data + val.slice(this._cursorPos));
      this._cursorPos += data.length;
      this.invalidate();
      return true;
    }

    return false;
  }

  private _getInputValue(): string {
    switch (this._step) {
      case 'api-key':     return this._apiKey;
      case 'base-url':    return this._baseUrl;
      case 'select-model': return this._model;
      default:            return '';
    }
  }

  private _setInputValue(value: string): void {
    switch (this._step) {
      case 'api-key':      this._apiKey = value;  break;
      case 'base-url':     this._baseUrl = value; break;
      case 'select-model': this._model = value;   break;
    }
  }

  private _saveConfig(entries: [keyof StrudelConfig, string][]): boolean {
    try {
      const config = new ConfigManager();
      for (const [key, value] of entries) {
        config.set(key, value);
      }
      return true;
    } catch (err: unknown) {
      // A disk-permission problem must not crash the TUI.
      console.warn(`Could not save configuration: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  private _selectProvider(preset: ProviderPreset): void {
    this._provider = preset;
    this._baseUrl = preset.baseUrl;
    this._model = preset.model;

    if (this._mode === 'provider') {
      this._onClose(this._saveConfig([
        ['baseUrl', preset.baseUrl],
        ['model', preset.model],
      ]));
      return;
    }

    this._step = 'api-key';
    this._cursorPos = 0;
    this._selectedIndex = 0;
    this.invalidate();
  }

  private _startModelFetch(): void {
    this._step = 'fetching-models';
    this._spinTick = 0;
    this.invalidate();

    fetchModels(this._apiKey, this._baseUrl)
      .then((models) => {
        if (models.length === 0) {
          this._fetchError = 'No models found. You can enter the model name manually.';
          this._models = [];
        } else {
          this._models = models;
          this._fetchError = null;
        }
        this._step = 'select-model';
        this._cursorPos = this._model.length;
        this.invalidate();
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        this._fetchError = `Could not fetch models: ${msg}. You can enter the model name manually.`;
        this._models = [];
        this._step = 'select-model';
        this._cursorPos = this._model.length;
        this.invalidate();
      });
  }

  private _renderSelectableList(lines: string[], cw: number, title: string, items: string[], hint: string): void {
    if (title) {
      lines.push(this._borderLine(styleText(title), cw));
      lines.push(this._borderLine('', cw));
    }

    const maxVisible = Math.min(items.length, 10);
    const scrollOffset = Math.max(0, this._selectedIndex - maxVisible + 1);

    for (let i = scrollOffset; i < Math.min(items.length, scrollOffset + maxVisible); i++) {
      const sel = i === this._selectedIndex;
      const indicator = (sel ? stylePrimary : styleTextMuted)(sel ? '▸' : ' ');
      const label = sel
        ? stylePrimaryBold(` ${items[i]}`)
        : styleText(` ${items[i]}`);
      lines.push(this._borderLine(indicator + label, cw));
    }

    if (hint) {
      lines.push(this._borderLine('', cw));
      lines.push(this._borderLine(styleTextMuted(hint), cw));
    }
  }

  private _renderProviderList(lines: string[], cw: number): void {
    this._renderSelectableList(
      lines,
      cw,
      ' Select an AI provider:',
      PROVIDERS.map((preset) => preset.label),
      ' Arrow keys to navigate, Enter to select',
    );
  }

  private _renderTextInput(lines: string[], cw: number, label: string, value: string, masked: boolean): void {
    const providerLabel = this._provider?.label ?? '';
    lines.push(this._borderLine(styleText(` Enter ${label} for ${providerLabel}:`), cw));
    lines.push(this._borderLine('', cw));

    const display = masked ? '*'.repeat(value.length) : value;
    const before = display.slice(0, this._cursorPos);
    const after = display.slice(this._cursorPos);
    const inputLine = styleTextDim(` ${label}: `) + styleText(before) + CURSOR_MARKER + styleText(after);
    lines.push(this._borderLine(inputLine, cw));

    lines.push(this._borderLine('', cw));
    const hint = this._step === 'api-key'
      ? ' Press Enter to continue'
      : ` Example: ${this._provider?.model || 'gpt-4o'}`;
    lines.push(this._borderLine(styleTextMuted(hint), cw));
  }

  private _renderFetching(lines: string[], cw: number): void {
    const frame = BRAILLE_DOTS[this._spinTick % BRAILLE_DOTS.length]!;
    const spinnerLine = stylePrimary(` ${frame} `) + styleText(` Fetching models from ${this._baseUrl}`);
    lines.push(this._borderLine(spinnerLine, cw));
  }

  private _renderModelList(lines: string[], cw: number): void {
    this._renderSelectableList(
      lines,
      cw,
      ` Select a model (${this._models.length} available):`,
      this._models.map((m) => (m.owned_by ? `${m.id}  (${m.owned_by})` : m.id)),
      ' Arrow keys to browse, Enter to select',
    );
  }

  private _renderConfirm(lines: string[], cw: number): void {
    const maskedKey = this._apiKey.length > 8
      ? this._apiKey.slice(0, 4) + '****' + this._apiKey.slice(-4)
      : '****';

    lines.push(this._borderLine(styleTextBold(' Configuration summary:'), cw));
    lines.push(this._borderLine('', cw));
    lines.push(this._borderLine(styleText('  Provider:  ') + stylePrimary(this._provider?.label ?? ''), cw));
    lines.push(this._borderLine(styleText('  API Key:   ') + styleWarning(maskedKey), cw));
    lines.push(this._borderLine(styleText('  Base URL:  ') + styleSuccess(this._baseUrl), cw));
    lines.push(this._borderLine(styleText('  Model:     ') + styleSuccess(this._model), cw));
    lines.push(this._borderLine('', cw));
    lines.push(this._borderLine(styleText(' Save this configuration?'), cw));
    lines.push(this._borderLine('', cw));

    this._renderSelectableList(lines, cw, '', ['Yes, save', 'No, cancel'], '');
  }

  private _borderLine(content: string, contentWidth: number): string {
    const pad = Math.max(0, contentWidth - visibleWidth(content));
    return styleBorder('│') + content + ' '.repeat(pad) + styleBorder('│');
  }

  invalidate(): void {
    this._invalidate?.();
  }
}
