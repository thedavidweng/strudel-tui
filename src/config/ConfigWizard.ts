import type { StrudelConfig } from './ConfigManager.js';
import { ConfigManager } from './ConfigManager.js';
import type { ModelInfo } from '../llm/OpenAIClient.js';

/**
 * Pure state machine behind the inline configuration UI.
 *
 * Everything except rendering lives here: provider selection, text editing,
 * model fetching/selection and the batched save. It has no dependency on
 * pi-tui, chalk or the terminal, so tests drive it with plain method calls
 * and the TUI adapter (InlineConfig) only translates key events into these
 * semantic actions and renders the exposed state.
 *
 * Model display labels are precomputed exactly once when the model list
 * arrives (`setModels`), never per render — with a 1,000-model provider the
 * render loop stays O(visible rows) instead of O(models).
 */

export interface ProviderPreset {
  label: string;
  value: string;
  baseUrl: string;
  model: string;
}

export const PROVIDERS: ProviderPreset[] = [
  { label: 'OpenAI', value: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: 'DeepSeek', value: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'Moonshot (Kimi)', value: 'moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-auto' },
  { label: 'Zhipu (GLM)', value: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { label: 'Qwen (Tongyi)', value: 'qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-turbo' },
  { label: 'OpenRouter', value: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o' },
  { label: 'Custom (OpenAI Compatible)', value: 'custom', baseUrl: '', model: '' },
];

export type ConfigStep = 'provider' | 'api-key' | 'base-url' | 'fetching-models' | 'select-model' | 'confirm';
export type WizardMode = 'config' | 'provider';

export interface WizardDeps {
  fetchModels: (apiKey: string, baseUrl: string) => Promise<ModelInfo[]>;
  /** Defaults to a real ConfigManager; tests inject a counting double. */
  saveEntries?: (entries: Partial<StrudelConfig>) => void;
}

export function modelLabel(m: ModelInfo): string {
  return m.owned_by ? `${m.id}  (${m.owned_by})` : m.id;
}

export class ConfigWizard {
  readonly mode: WizardMode;

  step: ConfigStep = 'provider';
  provider: ProviderPreset | null = null;
  apiKey = '';
  baseUrl = '';
  model = '';
  models: ModelInfo[] = [];
  /** Precomputed once in setModels — render reads these, never recomputes. */
  modelLabels: string[] = [];
  fetchError: string | null = null;

  selectedIndex = 0;
  cursorPos = 0;

  private readonly _deps: WizardDeps;
  private readonly _onInvalidate: () => void;
  private readonly _onClose: (saved: boolean) => void;
  private _closed = false;
  private _fetchGeneration = 0;

  constructor(mode: WizardMode, deps: WizardDeps, onInvalidate: () => void, onClose: (saved: boolean) => void) {
    this.mode = mode;
    this._deps = deps;
    this._onInvalidate = onInvalidate;
    this._onClose = onClose;
  }

  private invalidate(): void {
    this._onInvalidate();
  }

  private close(saved: boolean): void {
    if (this._closed) return;
    this._closed = true;
    this._fetchGeneration++;
    this._onClose(saved);
  }

  /** Item count of the list the current step navigates with up/down. */
  listLength(): number {
    switch (this.step) {
      case 'provider':
        return PROVIDERS.length;
      case 'select-model':
        return this.models.length;
      case 'confirm':
        return 2;
      default:
        return 0;
    }
  }

  up(): void {
    const n = this.listLength();
    if (n === 0) return;
    this.selectedIndex = (this.selectedIndex - 1 + n) % n;
    this.invalidate();
  }

  down(): void {
    const n = this.listLength();
    if (n === 0) return;
    this.selectedIndex = (this.selectedIndex + 1) % n;
    this.invalidate();
  }

  escape(): void {
    this.close(false);
  }

  /** Enter key: confirms a list selection or submits the active text field. */
  enter(): void {
    switch (this.step) {
      case 'provider':
        this.selectProvider(PROVIDERS[this.selectedIndex]!);
        break;
      case 'api-key':
        this.submitApiKey();
        break;
      case 'base-url':
        this.submitBaseUrl();
        break;
      case 'select-model':
        if (this.models.length > 0) {
          this.model = this.models[this.selectedIndex]!.id;
        }
        this.step = 'confirm';
        this.selectedIndex = 0;
        this.invalidate();
        break;
      case 'confirm':
        if (this.selectedIndex === 0) {
          this.close(this.saveConfig({
            apiKey: this.apiKey,
            baseUrl: this.baseUrl,
            model: this.model,
          }));
        } else {
          this.close(false);
        }
        break;
      case 'fetching-models':
        break;
    }
  }

  /** True when the current step is a text field (keys edit text). */
  get isTextStep(): boolean {
    if (this.step === 'api-key' || this.step === 'base-url') return true;
    return this.step === 'select-model' && this.models.length === 0;
  }

  get textValue(): string {
    switch (this.step) {
      case 'api-key':
        return this.apiKey;
      case 'base-url':
        return this.baseUrl;
      default:
        return this.model;
    }
  }

  private setTextValue(value: string): void {
    switch (this.step) {
      case 'api-key':
        this.apiKey = value;
        break;
      case 'base-url':
        this.baseUrl = value;
        break;
      default:
        this.model = value;
    }
  }

  cursorLeft(): void {
    this.cursorPos = Math.max(0, this.cursorPos - 1);
    this.invalidate();
  }

  cursorRight(): void {
    this.cursorPos = Math.min(this.textValue.length, this.cursorPos + 1);
    this.invalidate();
  }

  cursorHome(): void {
    this.cursorPos = 0;
    this.invalidate();
  }

  cursorEnd(): void {
    this.cursorPos = this.textValue.length;
    this.invalidate();
  }

  backspace(): void {
    const val = this.textValue;
    if (this.cursorPos > 0) {
      this.setTextValue(val.slice(0, this.cursorPos - 1) + val.slice(this.cursorPos));
      this.cursorPos--;
    }
    this.invalidate();
  }

  deleteForward(): void {
    const val = this.textValue;
    if (this.cursorPos < val.length) {
      this.setTextValue(val.slice(0, this.cursorPos) + val.slice(this.cursorPos + 1));
    }
    this.invalidate();
  }

  insertChar(ch: string): void {
    const val = this.textValue;
    this.setTextValue(val.slice(0, this.cursorPos) + ch + val.slice(this.cursorPos));
    this.cursorPos += ch.length;
    this.invalidate();
  }

  selectProvider(preset: ProviderPreset): void {
    this.provider = preset;
    this.baseUrl = preset.baseUrl;
    this.model = preset.model;

    if (this.mode === 'provider') {
      this.close(this.saveConfig({ baseUrl: preset.baseUrl, model: preset.model }));
      return;
    }

    this.step = 'api-key';
    this.cursorPos = 0;
    this.selectedIndex = 0;
    this.invalidate();
  }

  submitApiKey(): void {
    if (this.provider?.value === 'custom') {
      this.step = 'base-url';
      this.cursorPos = this.baseUrl.length;
    } else {
      this.startModelFetch();
    }
    this.selectedIndex = 0;
    this.invalidate();
  }

  submitBaseUrl(): void {
    this.startModelFetch();
    this.selectedIndex = 0;
    this.invalidate();
  }

  startModelFetch(): void {
    if (this._closed) return;
    this.step = 'fetching-models';
    const generation = ++this._fetchGeneration;
    this.invalidate();

    const isCurrent = () => !this._closed && generation === this._fetchGeneration;
    this._deps
      .fetchModels(this.apiKey, this.baseUrl)
      .then((models) => {
        if (!isCurrent()) return;
        if (models.length === 0) {
          this.fetchError = 'No models found. You can enter the model name manually.';
          this.setModels([]);
        } else {
          this.setModels(models);
          this.fetchError = null;
        }
        this.step = 'select-model';
        this.cursorPos = this.model.length;
        this.invalidate();
      })
      .catch((err: unknown) => {
        if (!isCurrent()) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.fetchError = `Could not fetch models: ${msg}. You can enter the model name manually.`;
        this.setModels([]);
        this.step = 'select-model';
        this.cursorPos = this.model.length;
        this.invalidate();
      });
  }

  /** Stores models and precomputes their display labels exactly once. */
  setModels(models: ModelInfo[]): void {
    this.models = models;
    this.modelLabels = models.map(modelLabel);
  }

  /**
   * One batched atomic write for the whole wizard — a 3-key save touches
   * the config file exactly once.
   */
  saveConfig(entries: Partial<StrudelConfig>): boolean {
    try {
      if (this._deps.saveEntries) {
        this._deps.saveEntries(entries);
      } else {
        new ConfigManager().setMany(entries);
      }
      return true;
    } catch (err: unknown) {
      // A disk-permission problem must not crash the TUI.
      console.warn(`Could not save configuration: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  maskedApiKey(): string {
    return this.apiKey.length > 8 ? this.apiKey.slice(0, 4) + '****' + this.apiKey.slice(-4) : '****';
  }
}
