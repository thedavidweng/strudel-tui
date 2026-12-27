import { describe, test, expect } from 'bun:test';
import { ChatCompletionDecoder } from '../src/llm/ChatCompletionDecoder';

function chunk(delta: Record<string, unknown>, finishReason: string | null = null): string {
  return JSON.stringify({ choices: [{ delta, finish_reason: finishReason }] });
}

describe('ChatCompletionDecoder', () => {
  test('maps content chunks to text_delta events', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push(chunk({ content: 'hello' }))).toEqual([{ type: 'text_delta', delta: 'hello' }]);
  });

  test('[DONE] sentinel yields done with finish_reason stop', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push('[DONE]')).toEqual([{ type: 'done', finish_reason: 'stop' }]);
  });

  test('ignores input after terminal event', () => {
    const d = new ChatCompletionDecoder();
    d.push('[DONE]');
    expect(d.push(chunk({ content: 'late' }))).toEqual([]);
    expect(d.push('[DONE]')).toEqual([]);
  });

  test('skips malformed JSON payloads', () => {
    const d = new ChatCompletionDecoder();
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(d.push('data: not json')).toEqual([]);
      expect(d.push('{broken')).toEqual([]);
    } finally {
      console.warn = warn;
    }
    expect(d.push(chunk({ content: 'still works' }))).toEqual([{ type: 'text_delta', delta: 'still works' }]);
  });

  test('tool call lifecycle: start, deltas, end on finish_reason', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push(chunk({
      tool_calls: [{ index: 0, id: 'call_1', function: { name: 'set_pattern', arguments: '' } }],
    }))).toEqual([{ type: 'tool_call_start', id: 'call_1', name: 'set_pattern' }]);

    expect(d.push(chunk({
      tool_calls: [{ index: 0, function: { arguments: '{"pat' } }],
    }))).toEqual([{ type: 'tool_call_delta', id: 'call_1', arguments_delta: '{"pat' }]);

    expect(d.push(chunk({
      tool_calls: [{ index: 0, function: { arguments: 'tern":"x"}' } }],
    }))).toEqual([{ type: 'tool_call_delta', id: 'call_1', arguments_delta: 'tern":"x"}' }]);

    expect(d.push(chunk({}, 'tool_calls'))).toEqual([
      { type: 'tool_call_end', id: 'call_1', name: 'set_pattern', arguments: '{"pattern":"x"}' },
      { type: 'done', finish_reason: 'tool_calls' },
    ]);
  });

  test('flushes pending tool calls on [DONE]', () => {
    const d = new ChatCompletionDecoder();
    d.push(chunk({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'f', arguments: '{"a"' } }] }));
    d.push(chunk({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }));
    expect(d.push('[DONE]')).toEqual([
      { type: 'tool_call_end', id: 'c1', name: 'f', arguments: '{"a":1}' },
      { type: 'done', finish_reason: 'stop' },
    ]);
  });

  test('flush emits pending tool calls at EOF without a done event', () => {
    const d = new ChatCompletionDecoder();
    d.push(chunk({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'f', arguments: '{"a"' } }] }));
    d.push(chunk({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }));
    expect(d.flush()).toEqual([
      { type: 'tool_call_end', id: 'c1', name: 'f', arguments: '{"a":1}' },
    ]);
    expect(d.flush()).toEqual([]);
  });

  test('tracks multiple parallel tool calls by index', () => {
    const d = new ChatCompletionDecoder();
    d.push(chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'fa', arguments: '1' } }] }));
    d.push(chunk({ tool_calls: [{ index: 1, id: 'b', function: { name: 'fb', arguments: '2' } }] }));
    const end = d.push('[DONE]');
    expect(end).toEqual([
      { type: 'tool_call_end', id: 'a', name: 'fa', arguments: '1' },
      { type: 'tool_call_end', id: 'b', name: 'fb', arguments: '2' },
      { type: 'done', finish_reason: 'stop' },
    ]);
  });

  test('tool call without id gets a synthesized id and no start event', () => {
    const d = new ChatCompletionDecoder();
    const events = d.push(chunk({ tool_calls: [{ index: 2, function: { arguments: 'x' } }] }));
    expect(events).toEqual([{ type: 'tool_call_delta', id: 'call_2', arguments_delta: 'x' }]);
  });

  test('valid JSON that is not an object is skipped without throwing', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push('null')).toEqual([]);
    expect(d.push('42')).toEqual([]);
    expect(d.push('[]')).toEqual([]);
    expect(d.push(chunk({ content: 'still works' }))).toEqual([{ type: 'text_delta', delta: 'still works' }]);
  });

  test('chunks without delta produce no events', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push(JSON.stringify({ choices: [{ finish_reason: null }] }))).toEqual([]);
    expect(d.push(JSON.stringify({ choices: [] }))).toEqual([]);
  });

  test('finish_reason without delta is ignored (matches client parity)', () => {
    const d = new ChatCompletionDecoder();
    expect(d.push(JSON.stringify({ choices: [{ finish_reason: 'stop' }] }))).toEqual([]);
  });

  test('content and tool calls in one chunk preserve order: text first', () => {
    const d = new ChatCompletionDecoder();
    const events = d.push(chunk({
      content: 'hi',
      tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: '{' } }],
    }));
    expect(events[0]).toEqual({ type: 'text_delta', delta: 'hi' });
    expect(events[1]).toEqual({ type: 'tool_call_start', id: 'c', name: 'f' });
  });

  test('finish_reason in same chunk as content flushes and completes', () => {
    const d = new ChatCompletionDecoder();
    const events = d.push(chunk({ content: 'end' }, 'stop'));
    expect(events).toEqual([
      { type: 'text_delta', delta: 'end' },
      { type: 'done', finish_reason: 'stop' },
    ]);
  });
});
