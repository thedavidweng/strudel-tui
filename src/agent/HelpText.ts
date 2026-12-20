// Help text rendering, derived from the canonical CommandRegistry so the
// command list can never drift from what the parser actually accepts.
import { COMMANDS } from '../interaction/CommandRegistry.js';

interface ShortcutInfo {
  keys: string;
  description: string;
}

interface ExamplePattern {
  name: string;
  code: string;
  description: string;
}

const KEYBOARD_SHORTCUTS: ShortcutInfo[] = [
  { keys: 'Ctrl+P', description: 'Toggle play/stop' },
  { keys: 'Ctrl+E', description: 'Edit pattern in place (Ctrl+X save, Ctrl+E/Esc discard)' },
  { keys: 'Ctrl+S', description: 'Save current pattern to file' },
  { keys: 'Ctrl+L', description: 'Clear message history' },
  { keys: 'Ctrl+C', description: 'Quit strudel-tui (press twice)' },
  { keys: 'Up/Down', description: 'Scroll through input history' },
];

const EXAMPLES: ExamplePattern[] = [
  {
    name: 'Basic drums',
    code: 's("bd sn hh cp")',
    description: 'Four basic drum sounds in sequence',
  },
  {
    name: 'Fast hi-hats',
    code: 's("hh*8")',
    description: 'Eight hi-hats per cycle',
  },
  {
    name: 'Kick and snare',
    code: 's("bd*4, [- sd]*2")',
    description: 'Four kicks with snare on beats 2 and 4',
  },
  {
    name: 'Melody',
    code: 'note("c d e f g a b c5").sound("triangle")',
    description: 'Simple ascending scale with triangle wave',
  },
  {
    name: 'Chord progression',
    code: 'note("<c e g> <d f a> <e g b>").sound("sawtooth").slow(2)',
    description: 'Slow chord progression with sawtooth',
  },
  {
    name: 'Techno beat',
    code: 's("bd*4, [- sd]*2, hh*8")',
    description: 'Classic techno kick-snare-hihat pattern',
  },
];

export function formatHelp(): string {
  const lines: string[] = [];

  lines.push('=== Commands ===');
  for (const cmd of COMMANDS) {
    if (!cmd.inHelp) continue;
    let line = `  ${cmd.helpUsage}  --  ${cmd.helpDescription}`;
    if (cmd.helpExample) {
      line += `\n    Example: ${cmd.helpExample}`;
    }
    lines.push(line);
  }

  lines.push('');
  lines.push('=== Keyboard Shortcuts ===');
  for (const shortcut of KEYBOARD_SHORTCUTS) {
    lines.push(`  ${shortcut.keys.padEnd(10)}  ${shortcut.description}`);
  }

  lines.push('');
  lines.push('=== Example Patterns ===');
  for (const ex of EXAMPLES) {
    lines.push(`  ${ex.name}: ${ex.code}`);
    lines.push(`    ${ex.description}`);
  }

  lines.push('');
  lines.push('Tip: Type any Strudel code directly to evaluate it as a pattern.');

  return lines.join('\n');
}
