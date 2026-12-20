import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { homedir } from 'node:os';

export interface StrudelConfig {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

const CONFIG_DIR = join(homedir(), '.strudel-tui');
const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

const DEFAULTS: Required<StrudelConfig> = {
  apiKey: '',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o',
  temperature: 0.7,
  maxTokens: 4096,
};

export interface ConfigManagerDeps {
  /** Test seam: observe or replace the atomic-write primitives. */
  writeFileSync?: typeof writeFileSync;
  renameSync?: typeof renameSync;
}

export class ConfigManager {
  private config: StrudelConfig;
  private readonly deps: ConfigManagerDeps;

  constructor(overrides?: Partial<StrudelConfig>, deps: ConfigManagerDeps = {}) {
    this.deps = deps;
    this.config = this.load();
    if (overrides) {
      this.config = { ...this.config, ...this._filterUndefined(overrides) };
    }
  }

  get<K extends keyof StrudelConfig>(key: K): StrudelConfig[K] {
    return this.config[key] ?? DEFAULTS[key];
  }

  getAll(): Required<StrudelConfig> {
    return { ...DEFAULTS, ...this._filterUndefined(this.config) };
  }

  set(key: keyof StrudelConfig, value: string | number): void {
    this.config = { ...this.config, [key]: value };
    this.save();
  }

  /**
   * Applies several keys in one batched, atomic write: the config file is
   * written exactly once (temp file + rename), so a wizard saving three
   * keys costs one disk write instead of three and can never leave a
   * half-updated file behind after a crash.
   */
  setMany(entries: Partial<StrudelConfig>): void {
    this.config = { ...this.config, ...this._filterUndefined(entries as StrudelConfig) };
    this.save();
  }

  isConfigured(): boolean {
    return !!this.config.apiKey && this.config.apiKey.length > 0;
  }

  private load(): StrudelConfig {
    if (!existsSync(CONFIG_FILE)) {
      return {};
    }
    try {
      const raw = readFileSync(CONFIG_FILE, 'utf-8');
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  private save(): void {
    if (!existsSync(CONFIG_DIR)) {
      mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    }
    // Unique temp name: two processes saving concurrently must not
    // collide on a shared `config.json.tmp` and serve a torn JSON.
    const tmp = `${CONFIG_FILE}.${randomBytes(6).toString('hex')}.tmp`;
    (this.deps.writeFileSync ?? writeFileSync)(tmp, JSON.stringify(this.config, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    (this.deps.renameSync ?? renameSync)(tmp, CONFIG_FILE);
  }

  private _filterUndefined(obj: StrudelConfig): StrudelConfig {
    const result: StrudelConfig = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) (result as Record<string, unknown>)[k] = v;
    }
    return result;
  }
}
