import { Key, matchesKey } from '@earendil-works/pi-tui';

import type { SlashCommandMenu } from './SlashCommandMenu.js';
import { commandNeedsArg } from './SlashCommandMenu.js';

export interface InputHost {
  readonly streaming: boolean;
  readonly editMode: boolean;
  readonly configPanelOpen: boolean;
  readonly slashMenu: SlashCommandMenu;

  getInputValue(): string;
  setInputValue(value: string): void;
  requestRender(): void;

  handleConfigPanelInput(data: string): boolean;
  interruptStream(): void;
  exit(): void;
  showExitHint(): void;
  enterEditMode(): void;
  playToggle(): void;
  savePattern(): void;
  clearMessages(): void;
  routeEditModeInput(data: string): { consume: boolean };
}

const EXIT_ARM_WINDOW_MS = 1500;

export class InputController {
  private readonly host: InputHost;
  private readonly history: string[] = [];
  private historyIndex = -1;
  private exitArmed = 0;

  constructor(host: InputHost) {
    this.host = host;
  }

  recordInput(value: string): void {
    this.history.push(value);
    this.historyIndex = -1;
  }

  resetHistoryNavigation(): void {
    this.historyIndex = -1;
  }

  handleInput(data: string): { consume?: boolean } | undefined {
    const host = this.host;

    if (host.configPanelOpen) {
      const consumed = host.handleConfigPanelInput(data);
      if (consumed) {
        host.requestRender();
        return { consume: true };
      }
      return undefined;
    }

    if (matchesKey(data, Key.ctrl('c'))) {
      return this.handleCtrlC();
    }

    if (host.editMode) {
      return host.routeEditModeInput(data);
    }

    if (matchesKey(data, Key.ctrl('e'))) {
      host.enterEditMode();
      return { consume: true };
    }

    if (matchesKey(data, Key.ctrl('p'))) {
      host.playToggle();
      return { consume: true };
    }

    if (matchesKey(data, Key.ctrl('s'))) {
      host.savePattern();
      return { consume: true };
    }

    if (matchesKey(data, Key.ctrl('l'))) {
      host.clearMessages();
      return { consume: true };
    }

    if (matchesKey(data, Key.escape)) {
      return this.handleEscape();
    }

    if (matchesKey(data, Key.tab) && host.slashMenu.visible) {
      return this.handleTab();
    }

    if (matchesKey(data, Key.up)) {
      return this.handleUp();
    }

    if (matchesKey(data, Key.down)) {
      return this.handleDown();
    }

    queueMicrotask(() => {
      host.slashMenu.setFilter(host.getInputValue());
      host.requestRender();
    });

    return undefined;
  }

  private handleCtrlC(): { consume: boolean } {
    const host = this.host;
    if (host.streaming) {
      host.interruptStream();
      return { consume: true };
    }
    const now = Date.now();
    if (now - this.exitArmed < EXIT_ARM_WINDOW_MS) {
      host.exit();
      return { consume: true };
    }
    this.exitArmed = now;
    if (host.getInputValue().length > 0) {
      host.setInputValue('');
      host.slashMenu.setFilter('');
    } else {
      host.showExitHint();
    }
    host.requestRender();
    return { consume: true };
  }

  private handleEscape(): { consume?: boolean } | undefined {
    const host = this.host;
    if (host.slashMenu.visible) {
      host.slashMenu.setFilter('');
      host.setInputValue('');
      host.requestRender();
      return { consume: true };
    }
    if (host.getInputValue().length > 0) {
      host.setInputValue('');
      host.slashMenu.setFilter('');
      host.requestRender();
      return { consume: true };
    }
    return undefined;
  }

  private handleTab(): { consume: boolean } {
    const host = this.host;
    const menu = host.slashMenu;
    menu.confirm();
    const selected = menu.getSelected();
    if (selected) {
      host.setInputValue(commandNeedsArg(selected.name) ? selected.name + ' ' : selected.name);
      menu.setFilter('');
    }
    host.requestRender();
    return { consume: true };
  }

  private handleUp(): { consume: boolean } {
    const host = this.host;
    const menu = host.slashMenu;
    if (menu.visible) {
      menu.navigateUp();
      host.requestRender();
      return { consume: true };
    }
    if (this.history.length > 0) {
      const idx = this.historyIndex + 1;
      if (idx < this.history.length) {
        this.historyIndex = idx;
        host.setInputValue(this.history[this.history.length - 1 - idx]!);
        menu.setFilter(host.getInputValue());
        host.requestRender();
      }
    }
    return { consume: true };
  }

  private handleDown(): { consume: boolean } {
    const host = this.host;
    const menu = host.slashMenu;
    if (menu.visible) {
      menu.navigateDown();
      host.requestRender();
      return { consume: true };
    }
    if (this.historyIndex > 0) {
      this.historyIndex -= 1;
      host.setInputValue(this.history[this.history.length - 1 - this.historyIndex]!);
    } else {
      this.historyIndex = -1;
      host.setInputValue('');
    }
    menu.setFilter(host.getInputValue());
    host.requestRender();
    return { consume: true };
  }
}
