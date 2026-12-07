import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HistoryMessage } from './ChatLog.js';

interface PatternSnapshot {
  pattern: string;
  timestamp: number;
}

export interface SessionData {
  id: string;
  messages: HistoryMessage[];
  patternStack: PatternSnapshot[];
  currentIndex: number;
  createdAt: number;
  updatedAt: number;
}

function sessionDir(): string {
  return join(homedir(), '.strudel-tui', 'sessions');
}

let sessionDirEnsured = false;

async function ensureSessionDir(): Promise<void> {
  if (!sessionDirEnsured) {
    await mkdir(sessionDir(), { recursive: true, mode: 0o700 });
    sessionDirEnsured = true;
  }
}

export class SessionStore {
  static async save(data: SessionData): Promise<void> {
    try {
      await ensureSessionDir();
      const filePath = join(sessionDir(), `${data.id}.json`);
      const contents = JSON.stringify(data, null, 2);
      try {
        await writeFile(filePath, contents, { encoding: 'utf-8', mode: 0o600 });
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        sessionDirEnsured = false;
        await ensureSessionDir();
        await writeFile(filePath, contents, { encoding: 'utf-8', mode: 0o600 });
      }
    } catch (err: unknown) {
      console.warn('[SessionStore] Failed to save session:', err instanceof Error ? err.message : err);
    }
  }
}
