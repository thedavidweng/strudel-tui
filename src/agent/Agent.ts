import { PatternService } from '../pattern/PatternService.js';
import { ToolExecutor } from './ToolExecutor.js';
import { KeywordAdapter } from './KeywordAdapter.js';
import { LLMAdapter } from './LLMAdapter.js';
import { ConfigManager } from '../config/ConfigManager.js';
import type { StrudelConfig } from '../config/ConfigManager.js';
import type { AudioControl } from './ToolExecutor.js';

export interface AgentResponse {
  action: string;
  message: string;
  pattern?: string;
  error?: string;
}

export type AgentEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call'; name: string; args: Record<string, any> }
  | { type: 'tool_result'; name: string; result: string }
  | { type: 'done'; response: AgentResponse }
  | { type: 'error'; error: string };

export type AgentEventHandler = (event: AgentEvent) => void;

export class Agent {
  private readonly _service: PatternService;
  private readonly _executor: ToolExecutor;
  private readonly _keyword: KeywordAdapter;
  private _llm: LLMAdapter | null;

  constructor(initialPattern = '', configOverrides?: Partial<StrudelConfig>, audio?: AudioControl) {
    this._service = PatternService.create(initialPattern);
    this._executor = new ToolExecutor(this._service, audio);
    this._keyword = new KeywordAdapter(this._executor, this._service.owner);

    this._llm = null;
    this._initLLM(configOverrides);
  }

  get hasLLM(): boolean {
    return this._llm !== null;
  }

  get patternService(): PatternService {
    return this._service;
  }

  /**
   * Re-reads config from disk and rebuilds the LLM adapter. Called after the
   * in-app config panel saves, so a newly entered API key takes effect
   * without restarting. Pattern state is preserved.
   */
  reloadConfig(): void {
    this._initLLM();
  }

  private _initLLM(overrides?: Partial<StrudelConfig>): void {
    const config = new ConfigManager(overrides);
    this._llm = config.isConfigured()
      ? new LLMAdapter(this._executor, this._service.owner, config.getAll() as StrudelConfig & { apiKey: string })
      : null;
  }

  get currentPattern(): string {
    return this._service.current;
  }

  setPattern(pattern: string): void {
    this._service.set(pattern);
  }

  async processUserMessageStreaming(
    message: string,
    onEvent: AgentEventHandler,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this._llm) {
      const response = await this._keyword.processMessage(message);
      onEvent({ type: 'done', response });
      return;
    }

    await this._llm.processMessageStreaming(message, this._service.current, onEvent, signal);
  }

  async processUserMessage(message: string): Promise<AgentResponse> {
    return await this._keyword.processMessage(message);
  }

  undo(): string | undefined {
    return this._service.undo();
  }

  redo(): string | undefined {
    return this._service.redo();
  }
}
