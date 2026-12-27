import { ToolExecutor, type ToolExecutionResult } from './ToolExecutor.js';
import { PatternOwner } from '../pattern/PatternOwner.js';
import type { AgentResponse } from './Agent.js';
import { formatHelp } from './HelpText.js';
import { parseCommand } from '../interaction/CommandParser.js';

export class KeywordAdapter {
  private _executor: ToolExecutor;
  private _patterns: PatternOwner;

  constructor(executor: ToolExecutor, patterns: PatternOwner) {
    this._executor = executor;
    this._patterns = patterns;
  }

  async processMessage(message: string): Promise<AgentResponse> {
    const intent = parseCommand(message);
    let response: AgentResponse;

    try {
      switch (intent.type) {
        case 'play':
          response = { action: 'play', message: 'Starting playback...', pattern: this._patterns.currentPattern };
          break;

        case 'stop':
          await this._execute('stop_playback', {});
          response = { action: 'stop', message: 'Stopping playback.' };
          break;

        case 'generate': {
          const result = await this._execute('generate_pattern', { description: intent.description });
          response = this._toolResponse('generate', result, this._patterns.currentPattern);
          break;
        }

        case 'edit': {
          if (!this._patterns.currentPattern.trim()) {
            response = { action: 'edit', message: 'No pattern to edit.', error: 'No current pattern' };
            break;
          }
          const result = await this._execute('edit_pattern', { instruction: intent.instruction });
          response = { action: 'edit', message: result.message, pattern: this._patterns.currentPattern };
          break;
        }

        case 'validate': {
          if (!this._patterns.currentPattern.trim()) {
            response = { action: 'validate', message: 'No pattern to validate.' };
            break;
          }
          const result = await this._execute('validate_pattern', { code: this._patterns.currentPattern });
          response = this._toolResponse('validate', result, this._patterns.currentPattern);
          break;
        }

        case 'undo': {
          const restored = this._patterns.undo();
          if (restored === undefined) {
            response = { action: 'undo', message: 'Nothing to undo.' };
          } else {
            response = { action: 'undo', message: 'Reverted to previous pattern.', pattern: restored };
          }
          break;
        }

        case 'redo': {
          const restored = this._patterns.redo();
          if (restored === undefined) {
            response = { action: 'redo', message: 'Nothing to redo.' };
          } else {
            response = { action: 'redo', message: 'Re-applied pattern.', pattern: restored };
          }
          break;
        }

        case 'help':
          response = { action: 'help', message: formatHelp() };
          break;

        case 'load': {
          const result = await this._execute('load_pattern', { name: intent.name });
          response = result.ok
            ? { action: 'load', message: result.message, pattern: this._patterns.currentPattern }
            : { action: 'load', message: result.message, error: result.error ?? result.message };
          break;
        }

        case 'list': {
          const result = await this._execute('list_patterns', {});
          response = { action: 'list', message: result.message };
          break;
        }

        case 'pattern': {
          const result = await this._execute('set_pattern', { code: intent.code });
          response = result.ok
            ? { action: 'pattern', message: 'Pattern set.', pattern: intent.code }
            : { action: 'pattern', message: result.message, error: result.error ?? result.message };
          break;
        }

        default:
          response = { action: 'unknown', message: 'Could not understand input.', error: 'Unknown intent' };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      response = { action: 'error', message: `Error: ${msg}`, error: msg };
    }

    return response;
  }

  private async _execute(name: string, args: Record<string, any>): Promise<ToolExecutionResult> {
    const executor = this._executor as unknown as {
      executeTool: ToolExecutor['executeTool'];
      executeToolResult?: ToolExecutor['executeToolResult'];
    };
    if (executor.executeToolResult) return executor.executeToolResult(name, args);
    return { message: await executor.executeTool(name, args), ok: true };
  }

  private _toolResponse(action: string, result: ToolExecutionResult, pattern: string): AgentResponse {
    if (!result.ok) {
      return { action, message: result.message, error: result.error ?? result.message, pattern };
    }
    return { action, message: result.message, pattern };
  }
}
