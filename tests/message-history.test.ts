import { describe, test, expect } from 'bun:test';
import { MessageHistory } from '../src/tui/MessageHistory';

function stripAnsi(s: string): string {
  return s.replace(new RegExp('\\u001b\\[[0-9;]*m', 'g'), '');
}

type TranscriptShape = {
  _transcript: {
    length: number;
    lines(width: number): string[];
    _caches: Map<number, { wrapped: (string[] | null)[] }>;
  };
};

function transcript(history: MessageHistory): TranscriptShape['_transcript'] {
  return (history as unknown as TranscriptShape)._transcript;
}

function widthCache(history: MessageHistory, width: number) {
  return transcript(history)._caches.get(width)!;
}

describe('MessageHistory rendering', () => {
  test('renders message types with prefixes and wrapped indentation', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'user', content: 'hello' });
    history.addMessage({ type: 'agent', content: 'agent response ' + 'wraps '.repeat(20) });

    const text = history.render(32).map(stripAnsi).join('\n');
    expect(text).toContain('▸');
    expect(text).toContain('◆');
    expect(text).toContain('hello');
    expect(text).toContain('agent response');
  });

  test('shows empty state and clear restores it', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'system', content: 'temporary' });
    history.clear();
    const text = history.render(40).map(stripAnsi).join('\n');
    expect(text).toContain('No messages yet');
    expect(transcript(history).length).toBe(0);
  });

  test('repeated renders at one width reuse per-message lines', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'agent', content: 'cached content ' + 'x'.repeat(100) });
    const first = history.render(50);
    const cached = widthCache(history, 48).wrapped[0];
    const second = history.render(50);
    expect(second).toEqual(first);
    expect(widthCache(history, 48).wrapped[0]).toBe(cached);
  });

  test('changing width invalidates through width-specific wrapping', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'agent', content: 'width dependent ' + 'x'.repeat(100) });
    history.render(80);
    const wide = widthCache(history, 78).wrapped[0];
    history.render(30);
    const narrow = widthCache(history, 28).wrapped[0];
    expect(narrow).not.toBe(wide);
    expect(wide).toBeDefined();
    expect(wide!.length).not.toBe(narrow!.length);
  });

  test('streaming updates invalidate only the streaming message cache', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'user', content: 'first' });
    history.updateOrAddStreamingMessage('partial');
    history.render(60);
    const userCache = widthCache(history, 58).wrapped[0];
    const streamCache = widthCache(history, 58).wrapped[1];

    history.updateOrAddStreamingMessage('partial plus more');
    history.render(60);
    expect(widthCache(history, 58).wrapped[0]).toBe(userCache);
    expect(widthCache(history, 58).wrapped[1]).not.toBe(streamCache);
    expect(history.render(60).map(stripAnsi).join('\n')).toContain('partial plus more');
  });

  test('tool updates invalidate only the final tool message cache', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'agent', content: 'answer' });
    history.updateOrAddLastToolMessage('tool one');
    history.render(60);
    const agentCache = widthCache(history, 58).wrapped[0];

    history.updateOrAddLastToolMessage('tool two');
    history.render(60);
    expect(widthCache(history, 58).wrapped[0]).toBe(agentCache);
    expect(history.render(60).map(stripAnsi).join('\n')).toContain('tool two');
  });

  test('a tool result replaces its pending call after an intervening log line', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'tool', content: 'Stopping playback...', pending: true });
    history.addMessage({ type: 'system', content: 'audio backend stopped' });
    history.resolvePendingToolMessage('Playback stopped');
    const text = history.render(60).map(stripAnsi).join('\n');
    expect(text).toContain('Playback stopped');
    expect(text).not.toContain('Stopping playback...');
    expect(text).toContain('audio backend stopped');
  });

  test('setMessages replaces contents and cache shape', () => {
    const history = new MessageHistory();
    history.addMessage({ type: 'user', content: 'old' });
    history.setMessages([
      { type: 'system', content: 'one' },
      { type: 'error', content: 'two' },
    ]);
    expect(transcript(history).length).toBe(2);
    expect(transcript(history)._caches.size).toBe(0);
    const text = history.render(60).map(stripAnsi).join('\n');
    expect(text).toContain('one');
    expect(text).toContain('two');
    expect(text).not.toContain('old');
  });
});
