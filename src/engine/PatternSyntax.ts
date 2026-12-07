import { transpiler } from '@strudel/transpiler';

const VALIDATION_CACHE_LIMIT = 64;
const SCALES: number[][] = [
  [0, 2, 4, 5, 7, 9, 11],
  [0, 2, 3, 5, 7, 8, 10],
  [0, 2, 3, 5, 7, 9, 10],
  [0, 3, 5, 6, 7, 10],
  [0, 2, 4, 7, 9],
  [0, 3, 5, 7, 10],
];
const NOTE_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const SOUNDS = ['sawtooth', 'triangle', 'sine', 'square', 'pulse'];

interface ValidationError {
  message: string;
  line?: number;
  column?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors?: ValidationError[];
}

export class PatternSyntax {
  private _validationCache = new Map<string, ValidationResult>();

  validate(code: string): ValidationResult {
    const cached = this._validationCache.get(code);
    if (cached) {
      this._validationCache.delete(code);
      this._validationCache.set(code, cached);
      return cached;
    }

    const result = this._validateUncached(code);
    this._validationCache.set(code, result);
    if (this._validationCache.size > VALIDATION_CACHE_LIMIT) {
      const oldest = this._validationCache.keys().next().value;
      if (oldest !== undefined) this._validationCache.delete(oldest);
    }
    return result;
  }

  generateFromSeed(seed: string): string {
    const hash = hashString(seed);
    const scale = SCALES[hash % SCALES.length]!;

    const noteCount = 4 + ((hash >> 4) & 0x03);
    const notes: string[] = [];
    for (let i = 0; i < noteCount; i++) {
      const seedI = hashString(`${seed}_${i}`);
      const degree = seedI % scale.length;
      const octaveShift = (seedI >> 4) & 1;
      const midiNote = scale[degree]! + octaveShift * 12;
      const noteName = NOTE_NAMES[midiNote % 12]!;
      const octave = 3 + Math.floor(midiNote / 12);
      notes.push(`${noteName}${octave}`);
    }

    const sound = SOUNDS[(hash >> 12) % SOUNDS.length]!;
    const noteStr = notes.join(' ');
    return `note(\`${noteStr}\`).sound(\`${sound}\`)`;
  }

  private _validateUncached(code: string): ValidationResult {
    try {
      transpiler(code);
      return { valid: true };
    } catch (err: unknown) {
      const errors: ValidationError[] = [];

      if (err instanceof Error) {
        const loc = (err as { loc?: { line?: number; column?: number } }).loc;
        errors.push({
          message: err.message,
          line: loc?.line,
          column: loc?.column,
        });
      } else {
        errors.push({ message: String(err) });
      }

      return { valid: false, errors };
    }
  }
}

function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0xffffffff;
  }
  return Math.abs(hash);
}
