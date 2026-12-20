// Canonical command registry: the single source of truth for every
// slash command, keyword intent, help entry, and menu item. Consumers
// (SlashCommandMenu, KeywordAdapter via CommandParser, HelpText,
// StrudelTUI) derive their views from this table instead of keeping
// their own copies.

export type IntentType =
  | 'play'
  | 'stop'
  | 'generate'
  | 'edit'
  | 'validate'
  | 'undo'
  | 'redo'
  | 'help'
  | 'load'
  | 'list'
  | 'save'
  | 'clear'
  | 'quit'
  | 'config'
  | 'provider'
  | 'pattern';

export interface CommandSpec {
  intent: IntentType;
  /** Slash name without the leading slash, e.g. 'play'. */
  slash?: string;
  slashAliases?: string[];
  /** Bare keywords that trigger this intent, first is canonical. */
  keywords: string[];
  /** Keyword regex fragment: words are matched as `\s*(w1|w2)\b` or with arg. */
  takesArg?: boolean;
  argHint?: string;
  helpUsage?: string;
  helpDescription?: string;
  helpExample?: string;
  menuDescription?: string;
  inMenu: boolean;
  inHelp: boolean;
}

export const COMMANDS: CommandSpec[] = [
  {
    intent: 'play',
    slash: 'play',
    slashAliases: ['start', 'go'],
    keywords: ['play', 'start', 'go'],
    helpUsage: 'play / start / go',
    helpDescription: 'Start audio playback of the current pattern',
    menuDescription: 'Start playback',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'stop',
    slash: 'stop',
    slashAliases: ['pause', 'hush'],
    keywords: ['stop', 'pause', 'hush'],
    helpUsage: 'stop / pause / hush',
    helpDescription: 'Stop all playing patterns',
    menuDescription: 'Stop playback',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'generate',
    slash: 'make',
    slashAliases: ['create'],
    keywords: ['make', 'create', 'generate'],
    takesArg: true,
    argHint: '<desc>',
    helpUsage: 'make / create / generate <description>',
    helpDescription: 'Generate a new pattern from a text description',
    helpExample: 'make a funky drum beat',
    menuDescription: 'Generate a pattern',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'edit',
    slash: 'edit',
    slashAliases: ['change'],
    keywords: ['edit', 'change', 'modify'],
    takesArg: true,
    argHint: '<instruction>',
    helpUsage: 'edit / change / modify <instruction>',
    helpDescription: 'Modify the current pattern based on instructions',
    helpExample: 'edit make it slower',
    menuDescription: 'Edit the pattern',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'validate',
    keywords: ['validate', 'check'],
    helpUsage: 'validate / check',
    helpDescription: 'Validate the current pattern for syntax errors',
    inMenu: false,
    inHelp: true,
  },
  {
    intent: 'list',
    keywords: ['list', 'patterns'],
    helpUsage: 'list / patterns',
    helpDescription: 'List built-in and saved patterns',
    inMenu: false,
    inHelp: true,
  },
  {
    intent: 'load',
    slash: 'load',
    keywords: ['load', 'open'],
    takesArg: true,
    argHint: '<file>',
    helpUsage: 'load / open <name>',
    helpDescription: 'Load a pattern by name',
    helpExample: 'load acid',
    menuDescription: 'Load a file',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'undo',
    slash: 'undo',
    keywords: ['undo'],
    helpUsage: 'undo',
    helpDescription: 'Revert to the previous pattern',
    menuDescription: 'Revert to previous',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'redo',
    slash: 'redo',
    keywords: ['redo'],
    helpUsage: 'redo',
    helpDescription: 'Re-apply the last undone pattern change',
    menuDescription: 'Re-apply last change',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'help',
    slash: 'help',
    keywords: ['help'],
    helpUsage: 'help',
    helpDescription: 'Show this help message',
    menuDescription: 'Show commands',
    inMenu: true,
    inHelp: true,
  },
  {
    intent: 'save',
    slash: 'save',
    keywords: [],
    menuDescription: 'Save to file',
    inMenu: true,
    inHelp: false,
  },
  {
    intent: 'clear',
    slash: 'clear',
    slashAliases: ['cls'],
    keywords: [],
    menuDescription: 'Clear chat',
    inMenu: true,
    inHelp: false,
  },
  {
    intent: 'quit',
    slash: 'quit',
    slashAliases: ['exit', 'q'],
    keywords: [],
    menuDescription: 'Exit',
    inMenu: true,
    inHelp: false,
  },
  {
    intent: 'config',
    slash: 'config',
    keywords: [],
    menuDescription: 'Show AI config',
    inMenu: true,
    inHelp: false,
  },
  {
    intent: 'provider',
    slash: 'provider',
    keywords: [],
    menuDescription: 'Switch AI provider',
    inMenu: true,
    inHelp: false,
  },
];
