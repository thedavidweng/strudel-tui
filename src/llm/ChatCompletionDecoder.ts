export type StreamEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; arguments_delta: string }
  | { type: 'tool_call_end'; id: string; name: string; arguments: string }
  | { type: 'done'; finish_reason: string }
  | { type: 'error'; error: string };

interface ChatCompletionChunk {
  choices: Array<{
    delta: {
      role?: string;
      content?: string;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason: string | null;
  }>;
}

const EMPTY_EVENTS = Object.freeze([]) as unknown as StreamEvent[];

/**
 * Pure mapper from SSE data payloads to StreamEvents.
 *
 * Holds the streaming tool-call state machine (start/delta/end per tool call
 * index, argument pieces joined once at flush) so it can be driven and tested
 * without any network or stream machinery. Feed one SSE `data:` payload per
 * `push`; terminal events (`[DONE]` or a finish_reason) flush pending tool
 * calls and emit `done`, after which the decoder ignores further input.
 */
export class ChatCompletionDecoder {
  private _toolCalls: Map<number, { id: string; name: string; argumentParts: string[] }> = new Map();
  private _finished = false;

  push(data: string): StreamEvent[] {
    if (this._finished) return EMPTY_EVENTS;

    if (data === '[DONE]') {
      this._finished = true;
      return [...this._flushToolCalls(), { type: 'done', finish_reason: 'stop' }];
    }

    let chunk: ChatCompletionChunk;
    try {
      chunk = JSON.parse(data);
    } catch (err: unknown) {
      console.warn('[OpenAIClient] skipping malformed SSE chunk:', err instanceof Error ? err.message : err);
      return EMPTY_EVENTS;
    }

    // `chunk` may be valid JSON but not an object (null, arrays, scalars);
    // treat those like the client previously did when its broad try/catch
    // absorbed the TypeError: skip the payload.
    const delta = (chunk as ChatCompletionChunk | null)?.choices?.[0]?.delta;
    if (!delta) return EMPTY_EVENTS;

    let events: StreamEvent[] | null = null;
    if (delta.content) {
      (events ??= []).push({ type: 'text_delta', delta: delta.content });
    }

    if (delta.tool_calls) {
      for (const tc of delta.tool_calls) {
        const index = tc.index;
        let existing = this._toolCalls.get(index);
        if (!existing) {
          existing = {
            id: tc.id || `call_${index}`,
            name: tc.function?.name || '',
            argumentParts: [],
          };
          this._toolCalls.set(index, existing);
          if (tc.id && tc.function?.name) {
            (events ??= []).push({ type: 'tool_call_start', id: tc.id, name: tc.function.name });
          }
        }

        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name = tc.function.name;
        if (tc.function?.arguments) {
          existing.argumentParts.push(tc.function.arguments);
          (events ??= []).push({ type: 'tool_call_delta', id: existing.id, arguments_delta: tc.function.arguments });
        }
      }
    }

    const finishReason = (chunk as ChatCompletionChunk | null)?.choices?.[0]?.finish_reason;
    if (finishReason) {
      this._finished = true;
      (events ??= []).push(...this._flushToolCalls(), { type: 'done', finish_reason: finishReason });
    }
    return events ?? EMPTY_EVENTS;
  }

  flush(): StreamEvent[] {
    if (this._finished) return EMPTY_EVENTS;
    this._finished = true;
    const events = this._flushToolCalls();
    return events.length === 0 ? EMPTY_EVENTS : events;
  }

  private _flushToolCalls(): StreamEvent[] {
    const events: StreamEvent[] = [];
    for (const tc of this._toolCalls.values()) {
      events.push({
        type: 'tool_call_end',
        id: tc.id,
        name: tc.name,
        arguments: tc.argumentParts.join(''),
      });
    }
    this._toolCalls.clear();
    return events;
  }
}
