// Benchmarks for the interaction domain: keyword command processing,
// pattern set/undo/redo, and session artifact growth.
import { Agent } from '../src/agent/Agent';
import { parseCommand } from '../src/interaction/CommandParser';
import { readdirSync, rmSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function sessionDirSize(): number {
  const dir = join(homedir(), '.strudel-tui', 'sessions');
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).length;
}

async function timeIt(label: string, fn: () => Promise<void> | void, iterations = 1): Promise<number> {
  const start = performance.now();
  for (let i = 0; i < iterations; i++) await fn();
  const ms = (performance.now() - start) / iterations;
  console.log(`${label}: ${ms.toFixed(3)} ms/op`);
  return ms;
}

const results: Record<string, number> = {};

{
  const inputs = [
    'help',
    'play',
    'stop',
    '/make a beat',
    'edit make it slower',
    'load acid',
    'validate',
    'list',
    's("bd sn")',
    'playground',
  ];
  const parseRound = () => {
    for (let i = 0; i < 10000; i++) parseCommand(inputs[i % inputs.length]!);
  };
  for (let i = 0; i < 5; i++) parseRound();
  results['parse-command-10k'] = await timeIt('parse-command-10k', parseRound, 20);
}

{
  const agent = new Agent('s("bd sn")');
  for (let i = 0; i < 200; i++) await agent.processUserMessage('help');
  results['keyword-help-after-200'] = await timeIt('keyword-help-after-200', async () => {
    await agent.processUserMessage('help');
  }, 50);
}

{
  const agent = new Agent('s("bd sn")');
  for (let i = 0; i < 200; i++) await agent.processUserMessage('s("bd sn")');
  results['keyword-set-pattern-after-200'] = await timeIt('keyword-set-pattern-after-200', async () => {
    await agent.processUserMessage('s("bd sn hh")');
  }, 50);
}

{
  const agent = new Agent('s("bd")');
  for (let i = 0; i < 100; i++) agent.setPattern(`s("bd*${i + 1}")`);
  // Warm the JIT first so the measurement reflects steady-state cost.
  for (let i = 0; i < 20000; i++) { agent.undo(); agent.redo(); }
  results['undo-redo-2000'] = await timeIt('undo-redo-2000', () => {
    for (let i = 0; i < 2000; i++) {
      agent.undo();
      agent.redo();
    }
  }, 10);
}

{
  const dir = join(homedir(), '.strudel-tui', 'sessions');
  if (existsSync(dir)) rmSync(dir, { recursive: true });
  const agent = new Agent('s("bd sn")');
  for (let i = 0; i < 10; i++) await agent.processUserMessage('help');
  await new Promise((r) => setTimeout(r, 100));
  const artifacts = sessionDirSize();
  console.log(`session-artifacts-after-10-messages: ${artifacts}`);
  results['session-artifacts'] = artifacts;
}

console.log('\nJSON:' + JSON.stringify(results));
