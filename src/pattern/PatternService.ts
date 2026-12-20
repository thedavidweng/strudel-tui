// Deep pattern domain service: the one owner of the current pattern,
// its undo/redo history, validation, seed generation, heuristic edits,
// and load/save persistence. ToolExecutor and the TUI layer go through
// this service instead of coordinating PatternOwner/PatternSyntax/
// PatternLoader themselves.
import { PatternOwner, applyEditHeuristic } from './PatternOwner.js';
import { PatternSyntax, type ValidationResult } from '../engine/PatternSyntax.js';
import { PatternLoader } from '../engine/PatternLoader.js';
import { Engine } from '../engine/Engine.js';

export class PatternService {
  static create(initialPattern = ''): PatternService {
    return new PatternService(new PatternOwner(initialPattern));
  }

  /** Shares an existing owner's state (undo stack included). */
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

  /** Records a new pattern without validating (caller already checked). */
  set(code: string): void {
    this._owner.set(code);
  }

  validate(code: string): ValidationResult {
    return this._syntax.validate(code);
  }

  /** Validates code and adopts it. Returns an error string or null. */
  validateAndSet(code: string, errorPrefix: string): string | null {
    const validation = this._syntax.validate(code);
    if (!validation.valid) {
      return `${errorPrefix}: ${validation.errors?.map((e) => e.message).join('; ')}`;
    }
    this._owner.set(code);
    return null;
  }

  generate(description: string): string {
    const pattern = this._syntax.generateFromSeed(description);
    this._owner.set(pattern);
    return pattern;
  }

  /** Applies the heuristic edit. Returns the edited code, or null when no edit applies. */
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

  async save(name: string): Promise<void> {
    await this._loader.savePattern(name, this._owner.currentPattern);
  }

  async saveCode(name: string, code: string): Promise<void> {
    await this._loader.savePattern(name, code);
  }
}
