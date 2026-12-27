import { describe, test, expect } from 'bun:test';
import { COMMANDS } from '../src/interaction/CommandRegistry';
import { parseCommand } from '../src/interaction/CommandParser';
import { SLASH_COMMANDS, findSlashCommand, commandNeedsArg } from '../src/tui/SlashCommandMenu';
import { formatHelp } from '../src/agent/HelpText';

describe('CommandRegistry', () => {
  test('every menu command has a slash name and description', () => {
    for (const cmd of SLASH_COMMANDS) {
      expect(cmd.name.startsWith('/')).toBe(true);
      expect(cmd.description.length).toBeGreaterThan(0);
    }
  });

  test('slash menu covers the expected canonical commands', () => {
    const names = SLASH_COMMANDS.map((c) => c.name);
    for (const expected of ['/play', '/stop', '/make', '/edit', '/load', '/undo', '/redo', '/help', '/save', '/clear', '/quit', '/config', '/provider']) {
      expect(names).toContain(expected);
    }
  });

  test('menu entries derive from the registry, not a duplicate table', () => {
    const playSpec = COMMANDS.find((c) => c.intent === 'play')!;
    const playMenu = SLASH_COMMANDS.find((c) => c.name === '/play')!;
    expect(playMenu.description).toBe(playSpec.menuDescription);
    expect(playMenu.alias).toEqual(playSpec.slashAliases!.map((a) => '/' + a));
  });

  test('aliases resolve to their canonical command', () => {
    expect(findSlashCommand('/start')?.name).toBe('/play');
    expect(findSlashCommand('/hush')?.name).toBe('/stop');
    expect(findSlashCommand('/cls')?.name).toBe('/clear');
    expect(findSlashCommand('/q')?.name).toBe('/quit');
  });

  test('commandNeedsArg reflects registry arg metadata', () => {
    expect(commandNeedsArg('/make')).toBe(true);
    expect(commandNeedsArg('/edit')).toBe(true);
    expect(commandNeedsArg('/load')).toBe(true);
    expect(commandNeedsArg('/play')).toBe(false);
  });

  test('help text lists every registry help command', () => {
    const help = formatHelp();
    for (const cmd of COMMANDS.filter((c) => c.inHelp)) {
      expect(help).toContain(cmd.helpUsage!);
    }
  });
});

describe('CommandParser', () => {
  test('bare keyword intents', () => {
    expect(parseCommand('play').type).toBe('play');
    expect(parseCommand('stop').type).toBe('stop');
    expect(parseCommand('undo').type).toBe('undo');
    expect(parseCommand('redo').type).toBe('redo');
    expect(parseCommand('help').type).toBe('help');
    expect(parseCommand('validate').type).toBe('validate');
    expect(parseCommand('list').type).toBe('list');
  });

  test('aliases map to the same intent', () => {
    expect(parseCommand('start').type).toBe('play');
    expect(parseCommand('go').type).toBe('play');
    expect(parseCommand('pause').type).toBe('stop');
    expect(parseCommand('hush').type).toBe('stop');
    expect(parseCommand('check').type).toBe('validate');
    expect(parseCommand('patterns').type).toBe('list');
  });

  test('slash prefix carries the same intent', () => {
    expect(parseCommand('/play').type).toBe('play');
    expect(parseCommand('/help').type).toBe('help');
  });

  test('arg-taking commands capture their argument', () => {
    const gen = parseCommand('make a funky beat');
    expect(gen).toEqual({ type: 'generate', description: 'a funky beat' });
    const edit = parseCommand('edit make it slower');
    expect(edit).toEqual({ type: 'edit', instruction: 'make it slower' });
    const load = parseCommand('load acid');
    expect(load).toEqual({ type: 'load', name: 'acid' });
    const open = parseCommand('open acid');
    expect(open).toEqual({ type: 'load', name: 'acid' });
  });

  test('slash generate captures argument', () => {
    expect(parseCommand('/make a beat')).toEqual({ type: 'generate', description: 'a beat' });
  });

  test('keywords are case-insensitive', () => {
    expect(parseCommand('HeLp').type).toBe('help');
    expect(parseCommand('MAKE a beat')).toEqual({ type: 'generate', description: 'a beat' });
  });

  test('no-arg commands take precedence over trailing text', () => {
    expect(parseCommand('help make a beat').type).toBe('help');
    expect(parseCommand('play load acid').type).toBe('play');
  });

  test('slash whitespace still carries the command intent', () => {
    expect(parseCommand('/  make a beat')).toEqual({ type: 'generate', description: 'a beat' });
  });

  test('non-command input is pattern code', () => {
    expect(parseCommand('s("bd sn")')).toEqual({ type: 'pattern', code: 's("bd sn")' });
  });

  test('keywords inside pattern code are not matched mid-string', () => {
    // 'playground' is not 'play'
    expect(parseCommand('playground').type).toBe('pattern');
  });
});
