import { PatternService } from '../pattern/PatternService.js';
import { PatternOwner } from '../pattern/PatternOwner.js';

export interface AudioControl {
  play(code: string): Promise<'playing' | 'awaiting-browser'>;
  stop(): Promise<void>;
}

export interface ToolExecutionResult {
  message: string;
  ok: boolean;
  error?: string;
}

function success(message: string): ToolExecutionResult {
  return { message, ok: true };
}

function failure(message: string): ToolExecutionResult {
  return { message, ok: false, error: message };
}

export class ToolExecutor {
  private readonly _service: PatternService;
  private readonly _audio: AudioControl | null;

  constructor(patterns: PatternOwner | PatternService, audio?: AudioControl) {
    this._service = patterns instanceof PatternService ? patterns : PatternService.fromOwner(patterns);
    this._audio = audio ?? null;
  }

  async executeTool(name: string, args: Record<string, any>): Promise<string> {
    return (await this.executeToolResult(name, args)).message;
  }

  async executeToolResult(name: string, args: Record<string, any>): Promise<ToolExecutionResult> {
    const svc = this._service;
    switch (name) {
      case 'play_pattern': {
        if (args.code) {
          const validation = svc.validateAndSetResult(args.code, 'Invalid pattern');
          if (validation.ok === false) return failure(validation.error);
          const playback = await this._startPlayback(args.code);
          const message = `Pattern set. ${playback.message}`;
          return playback.ok ? success(message) : failure(message);
        }
        if (!svc.current.trim()) {
          return failure('No pattern to play.');
        }
        return await this._startPlayback(svc.current);
      }

      case 'stop_playback':
        if (this._audio) {
          try { await this._audio.stop(); } catch (err: unknown) {
            console.warn('[ToolExecutor] audio.stop failed:', err instanceof Error ? err.message : err);
          }
        }
        return success('Playback stopped.');

      case 'validate_pattern': {
        const result = svc.validate(args.code);
        if (result.valid) {
          return success('Valid pattern.');
        }
        return failure(`Invalid: ${result.errors?.map(e => e.message).join('; ')}`);
      }

      case 'generate_pattern': {
        const pattern = svc.generate(args.description);
        return success(`Generated: ${pattern}`);
      }

      case 'edit_pattern': {
        if (args.code) {
          const validation = svc.validateAndSetResult(args.code, 'Invalid pattern');
          if (validation.ok === false) return failure(validation.error);
          return success(`Pattern edited: ${args.code}`);
        }
        const edited = svc.edit(args.instruction ?? '');
        if (edited === null) {
          return failure('Could not apply that edit. Try being more specific or edit the pattern directly.');
        }
        const validation = svc.validateAndSetResult(edited, 'Edit produced invalid pattern');
        if (validation.ok === false) return failure(validation.error);
        return success(`Pattern edited: ${edited}`);
      }

      case 'set_pattern': {
        const validation = svc.validateAndSetResult(args.code, 'Invalid pattern');
        if (validation.ok === false) return failure(validation.error);
        return success(`Pattern set: ${args.code}`);
      }

      case 'get_pattern_info': {
        const info = await svc.info();
        if (info) return success(info);
        return failure(svc.current.trim() ? 'Could not analyze pattern.' : 'No pattern loaded.');
      }

      case 'list_patterns': {
        const patterns = await svc.list();
        if (patterns.length === 0) return success('No pattern files found.');
        return success(`Available patterns:\n${patterns.map(p => `  - ${p.name}${p.source === 'user' ? ' (user)' : ''}`).join('\n')}`);
      }

      case 'load_pattern': {
        const loaded = await svc.loadResult(args.name);
        if (loaded.ok === false) {
          return failure(`Could not load pattern: ${loaded.error}`);
        }
        return success(`Loaded "${args.name}": ${loaded.code}`);
      }

      case 'save_pattern': {
        if (!svc.current.trim()) return failure('No pattern to save.');
        try {
          await svc.save(args.name);
          return success(`Pattern saved as "${args.name}" in ${svc.userPatternDir}.`);
        } catch (err: unknown) {
          return failure(`Could not save pattern: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      default:
        return failure(`Unknown tool: ${name}`);
    }
  }

  private async _startPlayback(code: string): Promise<ToolExecutionResult> {
    if (!this._audio) return success(`Playing: ${code}`);
    try {
      const result = await this._audio.play(code);
      return result === 'awaiting-browser'
        ? success('A browser tab has been opened for audio — playback starts once the user clicks "Enable audio" there.')
        : success(`Playing: ${code}`);
    } catch (err: unknown) {
      return failure(`Audio playback failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
