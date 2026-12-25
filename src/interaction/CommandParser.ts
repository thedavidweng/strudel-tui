// Parses raw user input into a command intent, driven by the canonical
// CommandRegistry. Slash commands ("/make foo") carry the same intents
// as bare keywords. Anything that matches no keyword is pattern code.
import { COMMANDS, type IntentType } from './CommandRegistry.js';

export type Intent =
  | { type: 'play' }
  | { type: 'stop' }
  | { type: 'generate'; description: string }
  | { type: 'edit'; instruction: string }
  | { type: 'validate' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'help' }
  | { type: 'load'; name: string }
  | { type: 'list' }
  | { type: 'pattern'; code: string };

interface CompiledCommand {
  intent: IntentType;
  regex: RegExp;
  takesArg: boolean;
}

// Intent resolution order is significant: no-arg keyword commands win over
// arg-taking ones so 'edit' alone doesn't swallow input as a botched edit.
const NO_ARG_ORDER: IntentType[] = ['help', 'play', 'stop', 'undo', 'redo', 'validate', 'list'];
const ARG_ORDER: IntentType[] = ['load', 'generate', 'edit'];

function compile(intent: IntentType): CompiledCommand | null {
  const spec = COMMANDS.find((c) => c.intent === intent);
  if (!spec || spec.keywords.length === 0) return null;
  const words = spec.keywords.join('|');
  const regex = spec.takesArg
    ? new RegExp(`^\\s*(?:${words})\\s+(.+)`, 'i')
    : new RegExp(`^\\s*(?:${words})\\b`, 'i');
  return { intent, regex, takesArg: spec.takesArg ?? false };
}

const NO_ARG_MATCHERS = NO_ARG_ORDER.map(compile).filter((c): c is CompiledCommand => c !== null);
const ARG_MATCHERS = ARG_ORDER.map(compile).filter((c): c is CompiledCommand => c !== null);

export function parseCommand(message: string): Intent {
  const normalized = message.replace(/^\s*\//, '');

  for (const { intent, regex } of NO_ARG_MATCHERS) {
    if (regex.test(normalized)) return { type: intent } as Intent;
  }
  for (const { intent, regex } of ARG_MATCHERS) {
    const m = normalized.match(regex);
    if (!m) continue;
    const arg = m[1]!.trim();
    if (intent === 'load') return { type: 'load', name: arg };
    if (intent === 'generate') return { type: 'generate', description: arg };
    return { type: 'edit', instruction: arg };
  }
  return { type: 'pattern', code: message };
}
