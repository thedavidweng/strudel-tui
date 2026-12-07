import { describe, test, expect, beforeEach } from 'bun:test';
import { InputController, type InputHost } from '../src/tui/InputController';
import { SlashCommandMenu } from '../src/tui/SlashCommandMenu';

class FakeHost implements InputHost {
  streaming = false;
  editMode = false;
  configPanelOpen = false;
  readonly slashMenu = new SlashCommandMenu();

  inputValue = '';
  renderCount = 0;
  calls: string[] = [];

  getInputValue(): string {
    return this.inputValue;
  }
  setInputValue(value: string): void {
    this.inputValue = value;
  }
  requestRender(): void {
    this.renderCount++;
  }
  handleConfigPanelInput(_data: string): boolean {
    return this.configPanelConsumes;
  }
  configPanelConsumes = true;
  interruptStream(): void {
    this.streaming = false;
    this.calls.push('interruptStream');
  }
  exit(): void {
    this.calls.push('exit');
  }
  showExitHint(): void {
    this.calls.push('showExitHint');
  }
  enterEditMode(): void {
    this.calls.push('enterEditMode');
    this.editMode = true;
  }
  playToggle(): void {
    this.calls.push('playToggle');
  }
  savePattern(): void {
    this.calls.push('savePattern');
  }
  clearMessages(): void {
    this.calls.push('clearMessages');
  }
  routeEditModeInput(_data: string): { consume: boolean } {
    this.calls.push('routeEditModeInput');
    return { consume: true };
  }
}

const CTRL_C = '\x03';
const CTRL_E = '\x05';
const CTRL_P = '\x10';
const CTRL_S = '\x13';
const CTRL_L = '\x0c';
const ESCAPE = '\x1b';
const TAB = '\t';
const UP = '\x1b[A';
const DOWN = '\x1b[B';

describe('InputController', () => {
  let host: FakeHost;
  let controller: InputController;

  beforeEach(() => {
    host = new FakeHost();
    controller = new InputController(host);
  });

  describe('config panel routing', () => {
    test('routes input to config panel when open and consumes', () => {
      host.configPanelOpen = true;
      const result = controller.handleInput('a');
      expect(result).toEqual({ consume: true });
      expect(host.renderCount).toBe(1);
    });

    test('returns undefined when config panel does not consume', () => {
      host.configPanelOpen = true;
      host.configPanelConsumes = false;
      expect(controller.handleInput('a')).toBeUndefined();
    });

    test('config panel takes precedence over keybindings', () => {
      host.configPanelOpen = true;
      controller.handleInput(CTRL_P);
      expect(host.calls).not.toContain('playToggle');
    });
  });

  describe('ctrl+c handling', () => {
    test('interrupts stream when streaming', () => {
      host.streaming = true;
      const result = controller.handleInput(CTRL_C);
      expect(host.calls).toContain('interruptStream');
      expect(result).toEqual({ consume: true });
    });

    test('first ctrl+c with empty input arms exit and shows hint', () => {
      controller.handleInput(CTRL_C);
      expect(host.calls).toContain('showExitHint');
      expect(host.calls).not.toContain('exit');
    });

    test('double-tap ctrl+c exits', () => {
      controller.handleInput(CTRL_C);
      controller.handleInput(CTRL_C);
      expect(host.calls).toContain('exit');
    });

    test('ctrl+c clears non-empty input instead of hinting', () => {
      host.inputValue = 'hello';
      controller.handleInput(CTRL_C);
      expect(host.inputValue).toBe('');
      expect(host.calls).not.toContain('showExitHint');
      expect(host.calls).not.toContain('exit');
    });

    test('exit arm expires after the window', async () => {
      controller.handleInput(CTRL_C);
      await new Promise((r) => setTimeout(r, 1600));
      controller.handleInput(CTRL_C);
      expect(host.calls).not.toContain('exit');
      expect(host.calls.filter((c) => c === 'showExitHint').length).toBe(2);
    }, 5000);
  });

  describe('edit mode routing', () => {
    test('routes input to edit mode when active', () => {
      host.editMode = true;
      const result = controller.handleInput('x');
      expect(host.calls).toContain('routeEditModeInput');
      expect(result).toEqual({ consume: true });
    });

    test('edit mode takes precedence over global keybindings', () => {
      host.editMode = true;
      controller.handleInput(CTRL_P);
      expect(host.calls).not.toContain('playToggle');
    });
  });

  describe('global keybindings', () => {
    test('ctrl+e enters edit mode', () => {
      expect(controller.handleInput(CTRL_E)).toEqual({ consume: true });
      expect(host.calls).toContain('enterEditMode');
    });

    test('ctrl+p toggles playback', () => {
      controller.handleInput(CTRL_P);
      expect(host.calls).toContain('playToggle');
    });

    test('ctrl+s saves the pattern', () => {
      controller.handleInput(CTRL_S);
      expect(host.calls).toContain('savePattern');
    });

    test('ctrl+l clears messages', () => {
      controller.handleInput(CTRL_L);
      expect(host.calls).toContain('clearMessages');
    });
  });

  describe('escape handling', () => {
    test('escape closes the slash menu first', () => {
      host.slashMenu.setFilter('/pl');
      host.inputValue = '/pl';
      const result = controller.handleInput(ESCAPE);
      expect(result).toEqual({ consume: true });
      expect(host.inputValue).toBe('');
      expect(host.slashMenu.visible).toBe(false);
    });

    test('escape clears non-empty input when menu hidden', () => {
      host.inputValue = 'hello';
      const result = controller.handleInput(ESCAPE);
      expect(result).toEqual({ consume: true });
      expect(host.inputValue).toBe('');
    });

    test('escape with empty input is not consumed', () => {
      expect(controller.handleInput(ESCAPE)).toBeUndefined();
    });
  });

  describe('slash menu tab completion', () => {
    test('tab completes a command without args', () => {
      host.slashMenu.setFilter('/pla');
      controller.handleInput(TAB);
      expect(host.inputValue).toBe('/play');
    });

    test('tab completes a command with args adding trailing space', () => {
      host.slashMenu.setFilter('/mak');
      controller.handleInput(TAB);
      expect(host.inputValue).toBe('/make ');
    });

    test('tab without visible menu falls through', () => {
      const result = controller.handleInput(TAB);
      expect(result).toBeUndefined();
    });
  });

  describe('slash menu navigation', () => {
    test('up/down navigate the menu when visible', () => {
      host.slashMenu.setFilter('/');
      expect(controller.handleInput(UP)).toEqual({ consume: true });
      expect(controller.handleInput(DOWN)).toEqual({ consume: true });
      expect(host.inputValue).toBe('');
    });
  });

  describe('input history', () => {
    test('up recalls the most recent input', () => {
      controller.recordInput('first');
      controller.recordInput('second');
      controller.handleInput(UP);
      expect(host.inputValue).toBe('second');
    });

    test('up twice recalls older input', () => {
      controller.recordInput('first');
      controller.recordInput('second');
      controller.handleInput(UP);
      controller.handleInput(UP);
      expect(host.inputValue).toBe('first');
    });

    test('up does not go past the oldest entry', () => {
      controller.recordInput('only');
      controller.handleInput(UP);
      controller.handleInput(UP);
      expect(host.inputValue).toBe('only');
    });

    test('down returns to newer input then empty', () => {
      controller.recordInput('first');
      controller.recordInput('second');
      controller.handleInput(UP);
      controller.handleInput(UP);
      controller.handleInput(DOWN);
      expect(host.inputValue).toBe('second');
      controller.handleInput(DOWN);
      expect(host.inputValue).toBe('');
    });

    test('up with empty history still consumes', () => {
      expect(controller.handleInput(UP)).toEqual({ consume: true });
      expect(host.inputValue).toBe('');
    });

    test('recordInput resets navigation position', () => {
      controller.recordInput('first');
      controller.handleInput(UP);
      controller.recordInput('second');
      controller.handleInput(DOWN);
      expect(host.inputValue).toBe('');
    });
  });

  describe('plain input', () => {
    test('unhandled keys fall through and schedule a filter update', async () => {
      const result = controller.handleInput('a');
      expect(result).toBeUndefined();
      await new Promise((r) => queueMicrotask(r));
      expect(host.renderCount).toBeGreaterThan(0);
    });
  });
});
