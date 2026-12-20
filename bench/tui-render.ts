import { MessageHistory } from '../src/tui/MessageHistory.js';
import { PatternPanel } from '../src/tui/PatternPanel.js';

function bench(name: string, fn: () => void, iterations: number): number {
  fn();
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const total = performance.now() - start;
  const perOp = total / iterations;
  console.log(`${name}: ${perOp.toFixed(4)} ms/op (${iterations} iters, ${total.toFixed(1)} ms total)`);
  return perOp;
}

function makeContent(seed: number): string {
  const words = 'the quick brown fox jumps over a lazy dog while cats chase mice around the barn'.split(' ');
  let out = `msg${seed} `;
  let i = seed;
  while (out.length < 300) {
    out += words[i % words.length] + ' ';
    i++;
  }
  return out.slice(0, 300);
}

function transcript2000(): number {
  const history = new MessageHistory();
  for (let i = 0; i < 2000; i++) {
    history.addMessage({ type: i % 3 === 0 ? 'user' : 'agent', content: makeContent(i) });
  }
  history.render(100, 40);
  return bench('transcript-2000', () => {
    history.render(100, 40);
  }, 500);
}

function transcriptStreamingTail(): number {
  const history = new MessageHistory();
  for (let i = 0; i < 2000; i++) {
    history.addMessage({ type: 'agent', content: makeContent(i) });
  }
  const words = 'the quick brown fox jumps over a lazy dog while cats chase mice around the barn'.split(' ');
  let streamed = '';
  let tick = 0;
  return bench('transcript-streaming-tail', () => {
    tick++;
    streamed += words[tick % words.length] + ' ';
    history.updateOrAddStreamingMessage(streamed);
    history.render(100, 40);
  }, 500);
}

function makePattern(lines: number): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    out.push(`note("c3 e3 g3").gain(0.${i % 10}).slow(${1 + (i % 4)}) // line ${i}`);
  }
  return out.join('\n');
}

function pattern200(): number {
  const panel = new PatternPanel();
  panel.setPattern(makePattern(200));
  panel.render(100, 40);
  return bench('pattern-200', () => {
    panel.render(100, 40);
  }, 500);
}

function patternEditCursor(): number {
  const panel = new PatternPanel();
  panel.setPattern(makePattern(200));
  panel.enterEditMode();
  panel.render(100, 40);
  let tick = 0;
  return bench('pattern-edit-cursor', () => {
    tick++;
    panel.handleInput(tick % 2 === 0 ? '\u001b[A' : '\u001b[B');
    panel.render(100, 40);
  }, 500);
}

const results: Record<string, number> = {};
results['transcript-2000'] = transcript2000();
results['transcript-streaming-tail'] = transcriptStreamingTail();
results['pattern-200'] = pattern200();
results['pattern-edit-cursor'] = patternEditCursor();

console.log('\nJSON:' + JSON.stringify(results));
