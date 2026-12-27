import type { StrudelConfig } from '../config/ConfigManager.js';
import { SSEParser } from './SSEParser.js';
import { ChatCompletionDecoder } from './ChatCompletionDecoder.js';
import type { StreamEvent } from './ChatCompletionDecoder.js';

export type { StreamEvent } from './ChatCompletionDecoder.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface ModelInfo {
  id: string;
  name: string;
  owned_by?: string;
}

export async function fetchModels(apiKey: string, baseUrl: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const url = baseUrl.replace(/\/+$/, '') + '/models';
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch models: ${response.status} ${response.statusText}`);
  }
  const data = await response.json() as { data: Array<{ id: string; name?: string; owned_by?: string }> };
  return (data.data || [])
    .map(m => ({ id: m.id, name: m.name || m.id, owned_by: m.owned_by }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export class OpenAIClient {
  private apiKey: string;
  private baseUrl: string;
  private model: string;
  private temperature: number;
  private maxTokens: number;
  private _chatUrl: string;
  private _headers: Record<string, string>;

  constructor(config: StrudelConfig & { apiKey: string }) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl!.replace(/\/+$/, '');
    this.model = config.model!;
    this.temperature = config.temperature!;
    this.maxTokens = config.maxTokens!;
    this._chatUrl = `${this.baseUrl}/chat/completions`;
    this._headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  async *streamChat(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    signal?: AbortSignal,
  ): AsyncGenerator<StreamEvent> {
    const body: Record<string, any> = {
      model: this.model,
      messages,
      temperature: this.temperature,
      max_tokens: this.maxTokens,
      stream: true,
    };

    if (tools && tools.length > 0) {
      body.tools = tools;
    }

    const response = await fetch(this._chatUrl, {
      method: 'POST',
      headers: this._headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error');
      yield { type: 'error', error: `API error ${response.status}: ${errorText}` };
      return;
    }

    if (!response.body) {
      yield { type: 'error', error: 'No response body' };
      return;
    }

    const parser = new SSEParser(response.body);
    const decoder = new ChatCompletionDecoder();

    try {
      let data: string | null;
      while ((data = await parser.next()) !== null) {
        let finished = false;
        for (const event of decoder.push(data)) {
          yield event;
          if (event.type === 'done') finished = true;
        }
        if (finished) return;
      }
      for (const event of decoder.flush()) {
        yield event;
      }
    } finally {
      parser.release();
    }
  }
}
