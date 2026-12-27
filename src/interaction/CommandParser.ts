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

const NO_ARG_ORDER: IntentType[] = ['help', 'play', 'stop', 'undo', 'redo', 'validate', 'list'];
const ARG_ORDER: IntentType[] = ['load', 'generate', 'edit'];

function buildKeywordMap(order: IntentType[], takesArg: boolean): Map<string, IntentType> {
  const map = new Map<string, IntentType>();
  for (const intent of order) {
    const spec = COMMANDS.find((c) => c.intent === intent);
    if (!spec || (spec.takesArg ?? false) !== takesArg) continue;
    for (const keyword of spec.keywords) {
      const normalized = keyword.toLowerCase();
      if (!map.has(normalized)) map.set(normalized, intent);
    }
  }
  return map;
}

const NO_ARG_MAP = buildKeywordMap(NO_ARG_ORDER, false);
const ARG_MAP = buildKeywordMap(ARG_ORDER, true);

function isWhitespaceCode(code: number): boolean {
  return code === 0x20
    || (code >= 0x09 && code <= 0x0d)
    || code === 0xa0
    || code === 0x1680
    || (code >= 0x2000 && code <= 0x200a)
    || code === 0x2028
    || code === 0x2029
    || code === 0x202f
    || code === 0x205f
    || code === 0x3000
    || code === 0xfeff;
}

function isLineTerminatorCode(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
}

function isWordCode(code: number): boolean {
  return (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x5a)
    || (code >= 0x61 && code <= 0x7a)
    || code === 0x5f;
}

function readArgument(message: string, keywordEnd: number): string | null {
  if (!isWhitespaceCode(message.charCodeAt(keywordEnd))) return null;

  let endOfWhitespace = keywordEnd;
  while (endOfWhitespace < message.length && isWhitespaceCode(message.charCodeAt(endOfWhitespace))) {
    endOfWhitespace++;
  }

  // Mirror the legacy greedy `\s+` plus first-line `.+` capture; with only
  // whitespace left, the capture can start at a later non-line whitespace.
  let captureStart = -1;
  if (endOfWhitespace < message.length) {
    captureStart = endOfWhitespace;
  } else {
    for (let i = endOfWhitespace - 1; i > keywordEnd; i--) {
      if (!isLineTerminatorCode(message.charCodeAt(i))) {
        captureStart = i;
        break;
      }
    }
    if (captureStart === -1) return null;
  }

  let end = captureStart;
  while (end < message.length && !isLineTerminatorCode(message.charCodeAt(end))) end++;
  return message.slice(captureStart, end).trim();
}

export function parseCommand(message: string): Intent {
  let index = 0;
  while (index < message.length && isWhitespaceCode(message.charCodeAt(index))) index++;
  if (message.charCodeAt(index) === 0x2f) {
    index++;
    while (index < message.length && isWhitespaceCode(message.charCodeAt(index))) index++;
  }

  const wordStart = index;
  while (index < message.length && isWordCode(message.charCodeAt(index))) index++;
  const word = message.slice(wordStart, index).toLowerCase();

  if (word) {
    const noArgIntent = NO_ARG_MAP.get(word);
    if (noArgIntent) return { type: noArgIntent } as Intent;

    const argIntent = ARG_MAP.get(word);
    if (argIntent) {
      const arg = readArgument(message, index);
      if (arg !== null) {
        if (argIntent === 'load') return { type: 'load', name: arg };
        if (argIntent === 'generate') return { type: 'generate', description: arg };
        return { type: 'edit', instruction: arg };
      }
    }
  }

  return { type: 'pattern', code: message };
}
