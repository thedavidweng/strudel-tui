import { describe, test, expect } from 'bun:test';
import { InlineConfig } from '../src/tui/InlineConfig';
import type { ModelInfo } from '../src/llm/OpenAIClient';

function makeComponent(): InlineConfig {
  return new InlineConfig('config', () => {});
}

describe('InlineConfig', () => {
  test('renders the provider step by default', () => {
    const ic = makeComponent();
    const lines = ic.render(80);
    const text = lines.join('\n');
    expect(text).toContain('Select an AI provider');
    expect(text).toContain('OpenAI');
  });

  test('exposes the pure wizard as its state machine', () => {
    const ic = makeComponent();
    expect(ic.wizard.step).toBe('provider');
  });

  test('rendering the model list uses precomputed labels (no per-render recompute)', () => {
    const ic = makeComponent();
    const w = ic.wizard;
    const models = Array.from({ length: 1000 }, (_, i) => ({ id: `m${i}`, owned_by: 'o' }) as ModelInfo);
    w.setModels(models);
    w.step = 'select-model';
    w.selectedIndex = 500;

    const labelsBefore = w.modelLabels;
    const lines = ic.render(80);
    // Same array identity after render: labels were not recomputed.
    expect(w.modelLabels).toBe(labelsBefore);

    const text = lines.join('\n');
    expect(text).toContain('Select a model (1000 available)');
    expect(text).toContain('m500');
  });

  test('provider label cache source is stable across frames', () => {
    const ic = makeComponent();
    ic.render(80);
    const cache = () =>
      (ic as unknown as { _styledLabelCache: { source: readonly string[] | null } })._styledLabelCache;
    const source = cache().source;
    expect(source).not.toBeNull();
    ic.render(80);
    expect(cache().source).toBe(source);
  });

  test('render output is stable in width and bordered', () => {
    const ic = makeComponent();
    const lines = ic.render(80);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines[0]).toContain('╭');
    expect(lines[lines.length - 1]).toContain('╰');
  });

  test('confirm step renders the configuration summary', () => {
    const ic = makeComponent();
    const w = ic.wizard;
    w.provider = { label: 'OpenAI', value: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' };
    w.apiKey = 'sk-test-key-1234';
    w.baseUrl = 'https://api.openai.com/v1';
    w.model = 'gpt-4o';
    w.step = 'confirm';
    const text = ic.render(80).join('\n');
    expect(text).toContain('Configuration summary');
    expect(text).toContain('sk-t****1234');
    expect(text).not.toContain('sk-test-key-1234');
    expect(text).toContain('Yes, save');
  });

  test('fetch error is shown on the select-model step', () => {
    const ic = makeComponent();
    const w = ic.wizard;
    w.step = 'select-model';
    w.fetchError = 'Could not fetch models: boom. You can enter the model name manually.';
    const text = ic.render(80).join('\n');
    expect(text).toContain('Could not fetch models');
  });
});
