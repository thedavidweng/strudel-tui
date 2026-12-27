import { PatternOwner, applyEditHeuristic } from './PatternOwner.js';
import { PatternSyntax, type ValidationResult } from '../engine/PatternSyntax.js';
import { PatternLoader } from '../engine/PatternLoader.js';
import { Engine } from '../engine/Engine.js';

export type PatternSetResult = { ok: true } | { ok: false; error: string };
export type PatternLoadResult = { ok: true; code: string } | { ok: false; error: string };

export class PatternService {
  static create(initialPattern = ''): PatternService {
    return new PatternService(new PatternOwner(initialPattern));
  }

  static fromOwner(owner: PatternOwner): PatternService {
    return new PatternService(owner);
  }

  private readonly _owner: PatternOwner;
  private readonly _syntax: PatternSyntax;
  private readonly _loader: PatternLoader;
  private readonly _engine: Engine;

  private constructor(owner: PatternOwner) {
    this._owner = owner;
    this._syntax = new PatternSyntax();
    this._loader = new PatternLoader();
    this._engine = new Engine();
  }

  get current(): string {
    return this._owner.currentPattern;
  }

  get owner(): PatternOwner {
    return this._owner;
  }

  get userPatternDir(): string {
    return this._loader.userPatternDir;
  }

  set(code: string): void {
    this._owner.set(code);
  }

  validate(code: string): ValidationResult {
    return this._syntax.validate(code);
  }

  validateAndSetResult(code: string, errorPrefix: string): PatternSetResult {
    const validation = this._syntax.validate(code);
    if (!validation.valid) {
      return {
        ok: false,
        error: `${errorPrefix}: ${validation.errors?.map((e) => e.message).join('; ')}`,
      };
    }
    this._owner.set(code);
    return { ok: true };
  }

  validateAndSet(code: string, errorPrefix: string): string | null {
    const result = this.validateAndSetResult(code, errorPrefix);
    return result.ok === false ? result.error : null;
  }

  generate(description: string): string {
    const pattern = this._syntax.generateFromSeed(description);
    this._owner.set(pattern);
    return pattern;
  }

  edit(instruction: string): string | null {
    const edited = applyEditHeuristic(this._owner.currentPattern, instruction);
    if (edited === this._owner.currentPattern) return null;
    return edited;
  }

  undo(): string | undefined {
    return this._owner.undo();
  }

  redo(): string | undefined {
    return this._owner.redo();
  }

  async info(): Promise<string | null> {
    if (!this._owner.currentPattern.trim()) return null;
    const info = await this._engine.getPatternInfo(this._owner.currentPattern);
    if (!info) return null;
    return `Pattern info: ${info.eventCount} events, ${info.voices} voice(s): ${info.voiceNames.join(', ')}`;
  }

  async list(): Promise<{ name: string; source: string }[]> {
    return this._loader.listPatterns();
  }

  async load(name: string): Promise<string> {
    const code = await this._loader.loadPattern(name);
    this._owner.set(code);
    return code;
  }

  async loadResult(name: string): Promise<PatternLoadResult> {
    try {
      return { ok: true, code: await this.load(name) };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async save(name: string): Promise<void> {
    await this._loader.savePattern(name, this._owner.currentPattern);
  }
}
