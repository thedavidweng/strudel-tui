import { join } from 'node:path';

import {
  type Component,
  Container,
  Input,
  Key,
  matchesKey,
  ProcessTerminal,
  type TUI,
  TuiAltScreen,
} from '@earendil-works/pi-tui';

import { Agent } from '../agent/Agent.js';
import type { AgentEvent } from '../agent/Agent.js';
import { AudioController } from '../audio/AudioController.js';
import { PatternLoader } from '../engine/PatternLoader.js';
import { ConfigManager } from '../config/ConfigManager.js';
import type { StrudelConfig } from '../config/ConfigManager.js';
import { formatHelp } from '../agent/HelpText.js';
import { GutterContainer } from './GutterContainer.js';
import { InlineConfig } from './InlineConfig.js';
import { MessageHistory } from './MessageHistory.js';
import { PatternPanel } from './PatternPanel.js';
import { commandNeedsArg, findSlashCommand } from './SlashCommandMenu.js';
import { SlashCommandMenu } from './SlashCommandMenu.js';
import { InputController, type InputHost } from './InputController.js';
import { StatusBar } from './StatusBar.js';
import type { MessageType } from './MessageHistory.js';

export interface StrudelTUIOptions {
  initialPattern?: string;
  bpm: number;
  debug: boolean;
  configOverrides?: Partial<StrudelConfig>;
}

type ConfigPanelMode = 'config' | 'provider' | null;

const CHROME_GUTTER = 1;
const DEFAULT_PATTERN = `// Start typing your Strudel pattern here\nd1 $ s "bd sn"`;

// What each agent tool call looks like in the chat while it runs.
const TOOL_LABELS: Record<string, string> = {
  play_pattern: 'Starting playback',
  stop_playback: 'Stopping playback',
  validate_pattern: 'Checking the pattern',
  generate_pattern: 'Writing a pattern',
  edit_pattern: 'Editing the pattern',
  set_pattern: 'Updating the pattern',
  get_pattern_info: 'Reading the pattern',
  list_patterns: 'Listing saved patterns',
  load_pattern: 'Loading a pattern',
  save_pattern: 'Saving the pattern',
};

export class StrudelTUI implements InputHost {
  private readonly agent: Agent;
  private readonly audio: AudioController;
  private readonly configManager: ConfigManager;

  private readonly terminal: ProcessTerminal;
  private readonly tui: TUI;

  private readonly statusContainer: Container;
  private readonly transcriptContainer: GutterContainer;
  private readonly slashMenuContainer: GutterContainer;
  private readonly configContainer: GutterContainer;
  private readonly editorContainer: GutterContainer;

  private readonly statusBar: StatusBar;
  private readonly messageHistory: MessageHistory;
  private readonly patternPanel: PatternPanel;
  readonly slashMenu: SlashCommandMenu;
  private readonly inputField: Input;
  private configPanel: InlineConfig | null = null;

  private readonly bpm: number;
  private readonly debug: boolean;
  private playing = false;
  streaming = false;
  private streamingText = '';
  private streamingError = false;
  private readonly queuedMessages: string[] = [];
  private stopped = false;
  private savedConsole: Pick<Console, 'log' | 'warn' | 'error'> | null = null;
  private streamAbort: AbortController | null = null;
  private readonly inputController: InputController;
  private readonly patternLoader = new PatternLoader();

  constructor(options: StrudelTUIOptions) {
    const initialPattern = options.initialPattern ?? DEFAULT_PATTERN;
    this.bpm = options.bpm;
    this.debug = options.debug;

    this.configManager = new ConfigManager(options.configOverrides);
    this.audio = new AudioController((playing) => {
      this.playing = playing;
      this.statusBar.update({ playing });
      this.patternPanel.setPlaying(playing);
      this.tui.requestRender();
    });
    this.agent = new Agent(initialPattern, options.configOverrides, this.audio);

    this.terminal = new ProcessTerminal();
    this.tui = new TuiAltScreen(this.terminal);

    this.statusBar = new StatusBar({
      playing: false,
      bpm: this.bpm,
      patternName: 'untitled',
      mode: this.agent.hasLLM ? 'llm' : 'keyword',
      streaming: false,
      model: this.configManager.isConfigured() ? this.configManager.get('model') : undefined,
    });

    this.patternPanel = new PatternPanel();
    this.patternPanel.setPattern(this.agent.currentPattern);

    this.messageHistory = new MessageHistory();

    this.slashMenu = new SlashCommandMenu();

    this.inputField = new Input();
    this.inputField.onSubmit = (value: string) => this.handleSubmit(value);

    this.statusContainer = new Container();
    this.statusContainer.addChild(this.statusBar as unknown as Component);

    this.transcriptContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
    this.transcriptContainer.addChild(this.patternPanel as unknown as Component);
    this.transcriptContainer.addChild(this.messageHistory as unknown as Component);

    this.slashMenuContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
    this.slashMenuContainer.addChild(this.slashMenu as unknown as Component);

    this.configContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);

    this.editorContainer = new GutterContainer(CHROME_GUTTER, CHROME_GUTTER);
    this.editorContainer.addChild(this.inputField);

    this.tui.addChild(this.statusContainer);
    this.tui.addChild(this.transcriptContainer);
    this.tui.addChild(this.slashMenuContainer);
    this.tui.addChild(this.configContainer);
    this.tui.addChild(this.editorContainer);

    this.inputController = new InputController(this);
  }

  start(): void {
    // While the TUI owns the screen, stray console output (audio fallback
    // warnings, tool errors, library noise) would corrupt the frame —
    // surface it in the message history instead.
    this.redirectConsole();

    this.tui.addInputListener((data: string) => this.inputController.handleInput(data));

    this.tui.setFocus(this.inputField);

    this.renderWelcome();

    this.tui.start();

    this.log('TUI started');
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;

    this.restoreConsole();
    // Audio teardown talks to a WebView that may be wedged — cap the wait
    // so quitting can never hang the terminal.
    await withTimeout(
      (async () => {
        if (this.playing) await this.audio.stop().catch(() => {});
        await this.audio.shutdown().catch(() => {});
      })(),
      2000,
    );
    this.tui.stop();
  }

  /** Synchronous best-effort terminal restore for crash paths. */
  emergencyRestore(): void {
    this.restoreConsole();
    try {
      this.tui.stop();
    } catch {
      // Terminal may already be gone.
    }
  }

  exit(code = 0): void {
    void this.stop().finally(() => process.exit(code));
  }

  private redirectConsole(): void {
    if (this.savedConsole) return;
    this.savedConsole = { log: console.log, warn: console.warn, error: console.error };
    const capture = (type: MessageType) => (...args: unknown[]) => {
      const text = args
        .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : String(a)))
        .join(' ');
      if (text.trim()) this.addMessage(type, text);
    };
    console.log = capture('system');
    console.warn = capture('system');
    console.error = capture('error');
  }

  private restoreConsole(): void {
    if (!this.savedConsole) return;
    Object.assign(console, this.savedConsole);
    this.savedConsole = null;
  }

  private renderWelcome(): void {
    const isConfigured = this.agent.hasLLM;

    if (isConfigured) {
      this.addMessage('system', 'Type a message to ask the AI, or send /help for commands');
    } else {
      this.addMessage('system', 'No AI provider set: simple words like "play" or "stop" still work');
      this.addMessage('system', '  Send /config to add one, or /help for commands');
    }
  }

  get editMode(): boolean {
    return this.patternPanel.editMode;
  }

  get configPanelOpen(): boolean {
    return this.configPanel !== null;
  }

  getInputValue(): string {
    return this.inputField.getValue();
  }

  setInputValue(value: string): void {
    this.inputField.setValue(value);
  }

  requestRender(): void {
    this.tui.requestRender();
  }

  handleConfigPanelInput(data: string): boolean {
    return this.configPanel?.handleInput(data) ?? false;
  }

  interruptStream(): void {
    this.streamAbort?.abort();
    this.streaming = false;
    this.streamingError = true;
    if (this.streamingText) {
      this.messageHistory.finalizeStreamingMessage(this.streamingText);
      this.streamingText = '';
    }
    this.addMessage('system', 'Interrupted');
    this.statusBar.update({ streaming: false });
    this.tui.requestRender();
  }

  showExitHint(): void {
    this.addMessage('system', 'Press ctrl+c again to exit');
  }

  enterEditMode(): void {
    if (this.streaming) {
      this.addMessage('system', 'Cannot edit while the agent is working');
      return;
    }
    this.patternPanel.enterEditMode();
    this.tui.requestRender();
  }

  playToggle(): void {
    void this.handlePlayToggle();
  }

  savePattern(): void {
    void this.handleSave();
  }

  clearMessages(): void {
    this.messageHistory.clear();
    this.tui.requestRender();
  }

  routeEditModeInput(data: string): { consume: boolean } {
    if (matchesKey(data, Key.ctrl('x'))) {
      const edited = this.patternPanel.exitEditMode(true);
      // Commit to the pattern service so the next command or LLM
      // request sees the edit (and undo/redo covers it).
      this.agent.setPattern(edited);
      this.addMessage('system', 'Pattern updated');
      this.tui.requestRender();
      return { consume: true };
    }

    if (matchesKey(data, Key.ctrl('e')) || matchesKey(data, Key.escape)) {
      this.patternPanel.exitEditMode(false);
      this.addMessage('system', 'Edit discarded');
      this.tui.requestRender();
      return { consume: true };
    }

    this.patternPanel.handleInput(data);
    this.tui.requestRender();
    // Swallow everything while editing so the chat input stays inert.
    return { consume: true };
  }

  private handleSubmit(value: string): void {
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    if (this.streaming) return;

    this.inputField.setValue('');
    this.slashMenu.setFilter('');

    this.inputController.recordInput(trimmed);

    if (trimmed.startsWith('/')) {
      const cmd = findSlashCommand(trimmed);
      if (cmd) {
        this.addMessage('user', cmd.name);
        this.executeCommand(cmd.name);
        return;
      }
    }

    this.addMessage('user', trimmed);
    this.processUserMessage(trimmed);
  }

  executeCommand(cmdName: string): void {
    const needsArg = commandNeedsArg(cmdName);
    if (needsArg) {
      this.inputField.setValue(cmdName + ' ');
      this.tui.requestRender();
      return;
    }

    if (cmdName === '/config' || cmdName === '/provider') {
      this.openConfigPanel(cmdName === '/config' ? 'config' : 'provider');
      return;
    }

    const direct: Record<string, () => void | Promise<void>> = {
      '/play': () => {
        void this.handlePlay();
      },
      '/stop': () => {
        void this.handleStop();
        this.addMessage('system', 'Stopped');
      },
      '/save': () => { void this.handleSave(); },
      '/clear': () => { this.messageHistory.clear(); },
      '/help': () => { this.addMessage('system', formatHelp()); },
      '/quit': () => { this.exit(); },
      '/undo': () => {
        const restored = this.agent.undo();
        if (restored !== undefined) {
          this.patternPanel.setPattern(restored);
          this.addMessage('system', 'Reverted to previous pattern');
        } else {
          this.addMessage('system', 'Nothing to undo');
        }
      },
      '/redo': () => {
        const restored = this.agent.redo();
        if (restored !== undefined) {
          this.patternPanel.setPattern(restored);
          this.addMessage('system', 'Re-applied pattern');
        } else {
          this.addMessage('system', 'Nothing to redo');
        }
      },
    };

    if (direct[cmdName]) {
      void direct[cmdName]!();
      this.tui.requestRender();
      return;
    }

    if (this.agent.hasLLM) {
      this.runStreaming(cmdName);
    } else {
      this.runNonStreaming(cmdName);
    }
  }

  private processUserMessage(msg: string): void {
    if (this.streaming) {
      this.queuedMessages.push(msg);
      this.addMessage('system', 'Message queued (agent is busy)');
      this.tui.requestRender();
      return;
    }

    if (this.agent.hasLLM) {
      this.runStreaming(msg);
    } else {
      this.runNonStreaming(msg);
    }
  }

  private runStreaming(message: string): void {
    this.streaming = true;
    this.streamingText = '';
    this.streamingError = false;
    const controller = new AbortController();
    this.streamAbort = controller;
    this.statusBar.update({ streaming: true });

    (async () => {
      try {
        await this.agent.processUserMessageStreaming(
          message,
          (event: AgentEvent) => this.handleAgentEvent(event),
          controller.signal,
        );
      } catch (err: unknown) {
        this.addMessage('error', (err instanceof Error ? err.message : String(err)));
      } finally {
        // An interrupted stream can outlive its replacement — only the
        // stream that still owns the state may tear it down.
        if (this.streamAbort === controller) {
          this.streamAbort = null;
          this.streaming = false;
          this.statusBar.update({ streaming: false });
          this.flushQueue();
        }
      }
    })();
  }

  private runNonStreaming(message: string): void {
    (async () => {
      try {
        const response = await this.agent.processUserMessage(message);
        if (response.error) {
          this.addMessage('error', response.message);
        } else {
          this.addMessage('agent', response.message);
        }
        // response.pattern reflects a change the pattern service already owns,
        // so comparing against it would never fire — refresh the panel directly.
        // undefined means the action carried no pattern; an empty string is
        // still a real pattern state (e.g. redoing into a cleared edit).
        if (response.pattern !== undefined) {
          this.patternPanel.setPattern(response.pattern);
        }
        if (response.action === 'play') void this.handlePlay();
        else if (response.action === 'stop') void this.handleStop();
      } catch (err: unknown) {
        this.addMessage('error', (err instanceof Error ? err.message : String(err)));
      } finally {
        this.tui.requestRender();
        this.flushQueue();
      }
    })();
  }

  private handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'text_delta':
        this.streamingText += event.delta;
        this.messageHistory.updateOrAddStreamingMessage(this.streamingText + '▌');
        break;
      case 'tool_call':
        this.messageHistory.addMessage({
          type: 'tool',
          content: `${Object.hasOwn(TOOL_LABELS, event.name) ? TOOL_LABELS[event.name] : 'Working'}...`,
          pending: true,
        });
        this.tui.requestRender();
        break;
      case 'tool_result':
        this.messageHistory.resolvePendingToolMessage(event.result);
        break;
      case 'done':
        if (!this.streamingError) {
          const finalText = event.response.message || this.streamingText;
          if (finalText) {
            this.messageHistory.finalizeStreamingMessage(finalText);
          }
        }
        if (event.response.pattern !== undefined) {
          this.patternPanel.setPattern(event.response.pattern);
        }
        break;
      case 'error':
        this.streamingError = true;
        // Keep whatever text already streamed in — otherwise the message is
        // left as a dangling "▌" placeholder.
        if (this.streamingText) {
          this.messageHistory.finalizeStreamingMessage(this.streamingText);
          this.streamingText = '';
        }
        this.addMessage('error', event.error);
        break;
    }
    this.tui.requestRender();
  }

  private flushQueue(): void {
    if (this.queuedMessages.length === 0) return;
    const next = this.queuedMessages.shift()!;
    this.processUserMessage(next);
  }

  private async handlePlay(): Promise<void> {
    try {
      const result = await this.audio.play(this.agent.currentPattern);
      if (result === 'awaiting-browser') {
        this.addMessage('system', 'Opened a browser tab for audio — click "Enable audio" there. Your pattern starts automatically.');
        this.tui.requestRender();
        return;
      }
      this.playing = true;
      this.statusBar.update({ playing: true });
      this.patternPanel.setPlaying(true);
      this.tui.requestRender();
      this.addMessage('system', 'Playing');
    } catch (err: unknown) {
      this.addMessage('error', `Playback error: ${(err instanceof Error ? err.message : String(err))}`);
    }
  }

  private async handleStop(): Promise<void> {
    try {
      await this.audio.stop();
      this.playing = false;
      this.statusBar.update({ playing: false });
      this.patternPanel.setPlaying(false);
      this.tui.requestRender();
    } catch (err: unknown) {
      this.addMessage('error', `Stop error: ${(err instanceof Error ? err.message : String(err))}`);
    }
  }

  private async handlePlayToggle(): Promise<void> {
    if (this.playing) {
      await this.handleStop();
    } else {
      await this.handlePlay();
    }
  }

  private async handleSave(): Promise<void> {
    try {
      await this.patternLoader.savePattern('untitled', this.agent.currentPattern);
      this.addMessage('system', `Saved to ${join(this.patternLoader.userPatternDir, 'untitled.strudel')}`);
    } catch (err: unknown) {
      this.addMessage('error', `Save error: ${(err instanceof Error ? err.message : String(err))}`);
    }
  }

  private openConfigPanel(mode: ConfigPanelMode): void {
    if (!mode) return;

    this.configPanel = new InlineConfig(mode, (saved: boolean) => {
      this.closeConfigPanel(saved);
    });

    this.configContainer.clear();
    this.configContainer.addChild(this.configPanel as unknown as Component);

    this.addMessage('system', `Opening ${mode} panel... (press Escape to close)`);
    this.tui.requestRender();
  }

  private closeConfigPanel(saved: boolean): void {
    this.configContainer.clear();
    this.configPanel = null;

    if (saved) {
      this.agent.reloadConfig();
      const configured = this.agent.hasLLM;
      this.statusBar.update({
        mode: configured ? 'llm' : 'keyword',
        model: configured ? new ConfigManager().get('model') : undefined,
      });
      this.addMessage(
        'system',
        configured ? 'Configuration saved. AI is on.' : 'Configuration saved',
      );
    } else {
      this.addMessage('system', 'Configuration cancelled');
    }

    this.tui.requestRender();
  }

  private addMessage(type: MessageType, content: string): void {
    this.messageHistory.addMessage({ type, content });
    this.tui.requestRender();
  }

  private log(...args: unknown[]): void {
    if (this.debug) {
      this.addMessage('system', `[debug] ${args.map(String).join(' ')}`);
    }
  }
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return Promise.race([
    promise,
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ]);
}
