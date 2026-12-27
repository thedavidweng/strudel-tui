import type { Dirent } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import acid from '../../patterns/acid.strudel' with { type: 'text' };
import ambient from '../../patterns/ambient.strudel' with { type: 'text' };
import basicBeat from '../../patterns/basic-beat.strudel' with { type: 'text' };
import breakbeat from '../../patterns/breakbeat.strudel' with { type: 'text' };
import melody from '../../patterns/melody.strudel' with { type: 'text' };
import techno130 from '../../patterns/techno130.strudel' with { type: 'text' };

const BUILTIN_PATTERNS: Record<string, string> = {
  acid,
  ambient,
  'basic-beat': basicBeat,
  breakbeat,
  melody,
  techno130,
};

export interface PatternEntry {
  readonly name: string;
  readonly source: 'builtin' | 'user';
}

const BUILTIN_ENTRIES: PatternEntry[] = Object.keys(BUILTIN_PATTERNS).map((name) => Object.freeze({
  name,
  source: 'builtin' as const,
}));

const NAME_RE = /^[a-zA-Z0-9_-]+$/;
const EXT = '.strudel';

export class PatternLoader {
  private _userDir: string;
  private _dirEnsured = false;

  constructor(userDir: string = join(homedir(), '.strudel-tui', 'patterns')) {
    this._userDir = userDir;
  }

  get userPatternDir(): string {
    return this._userDir;
  }

  async listPatterns(): Promise<PatternEntry[]> {
    const entries = new Map<string, PatternEntry>();
    for (const entry of BUILTIN_ENTRIES) entries.set(entry.name, entry);

    let files: Dirent[] = [];
    try {
      files = await readdir(this._userDir, { withFileTypes: true });
    } catch {
      files = [];
    }

    const userEntries = await Promise.all(files.map(async (file): Promise<PatternEntry | null> => {
      if (!file.name.endsWith(EXT)) return null;
      const name = file.name.slice(0, -EXT.length);
      if (file.isFile()) return { name, source: 'user' };
      if (!file.isSymbolicLink()) return null;
      try {
        const info = await stat(join(this._userDir, file.name));
        return info.isFile() ? { name, source: 'user' } : null;
      } catch {
        return null;
      }
    }));

    for (const entry of userEntries) {
      if (entry) entries.set(entry.name, entry);
    }

    return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async loadPattern(name: string): Promise<string> {
    const safe = validateName(name);
    try {
      return await readFile(join(this._userDir, `${safe}${EXT}`), 'utf-8');
    } catch {
      // Built-ins are the fallback when no user file exists.
    }
    const builtin = BUILTIN_PATTERNS[safe];
    if (builtin !== undefined) return builtin;
    throw new Error(`No pattern named "${safe}".`);
  }

  async savePattern(name: string, code: string): Promise<void> {
    const safe = validateName(name);
    const filePath = join(this._userDir, `${safe}${EXT}`);
    await this._ensureDir();
    try {
      await writeFile(filePath, code, 'utf-8');
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this._dirEnsured = false;
      await this._ensureDir();
      await writeFile(filePath, code, 'utf-8');
    }
  }

  private async _ensureDir(): Promise<void> {
    if (this._dirEnsured) return;
    await mkdir(this._userDir, { recursive: true, mode: 0o700 });
    this._dirEnsured = true;
  }
}

function validateName(name: string): string {
  let trimmed = String(name ?? '').trim();
  if (trimmed.endsWith(EXT)) trimmed = trimmed.slice(0, -EXT.length);
  if (!NAME_RE.test(trimmed)) {
    throw new Error('Invalid pattern name. Use only letters, numbers, hyphens, and underscores.');
  }
  return trimmed;
}
