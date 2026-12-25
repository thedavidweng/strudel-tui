// Thin tool dispatch over the pattern domain: every stateful operation
// lives in PatternService; this class only adapts tool-call arguments
// to service methods and formats results, plus audio playback control.
import { PatternService } from '../pattern/PatternService.js';
import { PatternOwner } from '../pattern/PatternOwner.js';

export interface AudioControl {
  play(code: string): Promise<'playing' | 'awaiting-browser'>;
  stop(): Promise<void>;
}

export class ToolExecutor {
  private readonly _service: PatternService;
  private readonly _audio: AudioControl | null;

  constructor(patterns: PatternOwner | PatternService, audio?: AudioControl) {
    this._service = patterns instanceof PatternService ? patterns : PatternService.fromOwner(patterns);
    this._audio = audio ?? null;
  }

  async executeTool(name: string, args: Record<string, any>): Promise<string> {
    const svc = this._service;
    switch (name) {
      case 'play_pattern': {
        if (args.code) {
          const invalid = svc.validateAndSet(args.code, 'Invalid pattern');
          if (invalid) return invalid;
          return `Pattern set. ${await this._startPlayback(args.code)}`;
        }
        if (!svc.current.trim()) {
          return 'No pattern to play.';
        }
        return await this._startPlayback(svc.current);
      }

      case 'stop_playback':
        if (this._audio) {
          try { await this._audio.stop(); } catch (err: unknown) {
            console.warn('[ToolExecutor] audio.stop failed:', err instanceof Error ? err.message : err);
          }
        }
        return 'Playback stopped.';

      case 'validate_pattern': {
        const result = svc.validate(args.code);
        if (result.valid) {
          return 'Valid pattern.';
        }
        return `Invalid: ${result.errors?.map(e => e.message).join('; ')}`;
      }

      case 'generate_pattern': {
        const pattern = svc.generate(args.description);
        return `Generated: ${pattern}`;
      }

      case 'edit_pattern': {
        if (args.code) {
          const invalid = svc.validateAndSet(args.code, 'Invalid pattern');
          if (invalid) return invalid;
          return `Pattern edited: ${args.code}`;
        }
        const edited = svc.edit(args.instruction ?? '');
        if (edited === null) {
          return 'Could not apply that edit. Try being more specific or edit the pattern directly.';
        }
        const invalid = svc.validateAndSet(edited, 'Edit produced invalid pattern');
        if (invalid) return invalid;
        return `Pattern edited: ${edited}`;
      }

      case 'set_pattern': {
        const invalid = svc.validateAndSet(args.code, 'Invalid pattern');
        if (invalid) return invalid;
        return `Pattern set: ${args.code}`;
      }

      case 'get_pattern_info': {
        const info = await svc.info();
        return info ?? (svc.current.trim() ? 'Could not analyze pattern.' : 'No pattern loaded.');
      }

      case 'list_patterns': {
        const patterns = await svc.list();
        if (patterns.length === 0) return 'No pattern files found.';
        return `Available patterns:\n${patterns.map(p => `  - ${p.name}${p.source === 'user' ? ' (user)' : ''}`).join('\n')}`;
      }

      case 'load_pattern': {
        try {
          const code = await svc.load(args.name);
          return `Loaded "${args.name}": ${code}`;
        } catch (err: unknown) {
          return `Could not load pattern: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      case 'save_pattern': {
        if (!svc.current.trim()) return 'No pattern to save.';
        try {
          await svc.save(args.name);
          return `Pattern saved as "${args.name}" in ${svc.userPatternDir}.`;
        } catch (err: unknown) {
          return `Could not save pattern: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      default:
        return `Unknown tool: ${name}`;
    }
  }

  private async _startPlayback(code: string): Promise<string> {
    if (!this._audio) return `Playing: ${code}`;
    try {
      const result = await this._audio.play(code);
      return result === 'awaiting-browser'
        ? 'A browser tab has been opened for audio — playback starts once the user clicks "Enable audio" there.'
        : `Playing: ${code}`;
    } catch (err: unknown) {
      return `Audio playback failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}
