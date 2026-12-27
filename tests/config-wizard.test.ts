import { describe, test, expect } from 'bun:test';
import { ConfigWizard, PROVIDERS, modelLabel } from '../src/config/ConfigWizard';
import type { ModelInfo } from '../src/llm/OpenAIClient';

function makeWizard(opts: {
  mode?: 'config' | 'provider';
  models?: ModelInfo[];
  failFetch?: boolean;
  onClose?: (saved: boolean) => void;
  saves?: Record<string, unknown>[];
}) {
  const saves: Record<string, unknown>[] = opts.saves ?? [];
  const wizard = new ConfigWizard(
    opts.mode ?? 'config',
    {
      fetchModels: async () => {
        if (opts.failFetch) throw new Error('boom');
        return opts.models ?? [];
      },
      saveEntries: (entries) => {
        saves.push(entries as Record<string, unknown>);
      },
    },
    () => {},
    opts.onClose ?? (() => {}),
  );
  return { wizard, saves };
}

function driveToConfirm(wizard: ConfigWizard): void {
  wizard.selectProvider(PROVIDERS[0]!); // OpenAI -> api-key step
  for (const ch of 'sk-test-key-1234') wizard.insertChar(ch);
  wizard.enter(); // submit api key -> starts fetch
}

describe('ConfigWizard', () => {
  test('provider selection advances to api-key in config mode', () => {
    const { wizard } = makeWizard({});
    wizard.selectProvider(PROVIDERS[0]!);
    expect(wizard.step).toBe('api-key');
    expect(wizard.baseUrl).toBe('https://api.openai.com/v1');
    expect(wizard.model).toBe('gpt-4o');
  });

  test('provider mode saves baseUrl+model immediately in one batched write', () => {
    let closed: boolean | null = null;
    const { wizard, saves } = makeWizard({ mode: 'provider', onClose: (s) => (closed = s) });
    wizard.selectProvider(PROVIDERS[1]!);
    expect(closed).toBe(true);
    expect(saves.length).toBe(1);
    expect(saves[0]).toEqual({ baseUrl: PROVIDERS[1]!.baseUrl, model: PROVIDERS[1]!.model });
  });

  test('text editing: insert, backspace, cursor movement', () => {
    const { wizard } = makeWizard({});
    wizard.selectProvider(PROVIDERS[0]!);
    for (const ch of 'abc') wizard.insertChar(ch);
    expect(wizard.apiKey).toBe('abc');
    wizard.cursorLeft();
    wizard.insertChar('X');
    expect(wizard.apiKey).toBe('abXc');
    wizard.backspace();
    expect(wizard.apiKey).toBe('abc');
  });

  test('custom provider goes through base-url step before fetching', async () => {
    const { wizard } = makeWizard({ models: [{ id: 'm1' } as ModelInfo] });
    const custom = PROVIDERS.find((p) => p.value === 'custom')!;
    wizard.selectProvider(custom);
    for (const ch of 'key') wizard.insertChar(ch);
    wizard.enter();
    expect(wizard.step).toBe('base-url');
    for (const ch of 'https://x.test/v1') wizard.insertChar(ch);
    wizard.enter();
    expect(wizard.step).toBe('fetching-models');
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('select-model');
    expect(wizard.models.length).toBe(1);
  });

  test('model labels precomputed exactly once on arrival', async () => {
    const models = Array.from({ length: 1000 }, (_, i) => ({ id: `m${i}`, owned_by: 'org' }) as ModelInfo);
    const { wizard } = makeWizard({ models });
    wizard.selectProvider(PROVIDERS[0]!);
    wizard.enter();
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.modelLabels.length).toBe(1000);
    expect(wizard.modelLabels[0]).toBe('m0  (org)');
    const labelsRef = wizard.modelLabels;
    // Re-rendering must not recompute: array identity is stable.
    expect(wizard.modelLabels).toBe(labelsRef);
  });

  test('list navigation wraps around', () => {
    const { wizard } = makeWizard({});
    expect(wizard.selectedIndex).toBe(0);
    wizard.up();
    expect(wizard.selectedIndex).toBe(PROVIDERS.length - 1);
    wizard.down();
    expect(wizard.selectedIndex).toBe(0);
  });

  test('full flow saves apiKey+baseUrl+model in exactly one write', async () => {
    let closed: boolean | null = null;
    const models = [{ id: 'gpt-4o', owned_by: 'openai' } as ModelInfo];
    const { wizard, saves } = makeWizard({ models, onClose: (s) => (closed = s) });
    driveToConfirm(wizard);
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('select-model');
    wizard.enter(); // pick first model -> confirm
    expect(wizard.step).toBe('confirm');
    expect(wizard.selectedIndex).toBe(0);
    wizard.enter(); // "Yes, save"
    expect(closed).toBe(true);
    expect(saves.length).toBe(1);
    expect(saves[0]).toEqual({
      apiKey: 'sk-test-key-1234',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
    });
  });

  test('cancel on confirm step closes without saving', async () => {
    let closed: boolean | null = null;
    const models = [{ id: 'gpt-4o' } as ModelInfo];
    const { wizard, saves } = makeWizard({ models, onClose: (s) => (closed = s) });
    driveToConfirm(wizard);
    await new Promise((r) => setTimeout(r, 10));
    wizard.enter();
    wizard.down(); // "No, cancel"
    wizard.enter();
    expect(closed).toBe(false);
    expect(saves.length).toBe(0);
  });

  test('fetch failure falls back to manual model entry with error', async () => {
    const { wizard } = makeWizard({ failFetch: true });
    driveToConfirm(wizard);
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('select-model');
    expect(wizard.models.length).toBe(0);
    expect(wizard.fetchError).toContain('Could not fetch models');
    expect(wizard.isTextStep).toBe(true);
  });

  test('escape during model fetch ignores the late callback', async () => {
    let resolveFetch!: (models: ModelInfo[]) => void;
    const pending = new Promise<ModelInfo[]>((resolve) => {
      resolveFetch = resolve;
    });
    let closed: boolean | null = null;
    const wizard = new ConfigWizard(
      'config',
      { fetchModels: () => pending, saveEntries: () => {} },
      () => {},
      (saved) => {
        closed = saved;
      },
    );

    wizard.selectProvider(PROVIDERS[0]!);
    wizard.enter();
    expect(wizard.step).toBe('fetching-models');
    wizard.escape();
    expect(closed).toBe(false);

    resolveFetch([{ id: 'late-model' } as ModelInfo]);
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('fetching-models');
    expect(wizard.models).toEqual([]);
    expect(wizard.fetchError).toBeNull();
  });

  test('only the latest model fetch generation updates state', async () => {
    const resolvers: Array<(models: ModelInfo[]) => void> = [];
    const wizard = new ConfigWizard(
      'config',
      {
        fetchModels: () => new Promise<ModelInfo[]>((resolve) => resolvers.push(resolve)),
        saveEntries: () => {},
      },
      () => {},
      () => {},
    );

    wizard.selectProvider(PROVIDERS[0]!);
    wizard.enter();
    wizard.startModelFetch();
    expect(resolvers.length).toBe(2);

    resolvers[0]!([{ id: 'stale-model' } as ModelInfo]);
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('fetching-models');
    expect(wizard.models).toEqual([]);

    resolvers[1]!([{ id: 'current-model' } as ModelInfo]);
    await new Promise((r) => setTimeout(r, 10));
    expect(wizard.step).toBe('select-model');
    expect(wizard.models.map((m) => m.id)).toEqual(['current-model']);
  });

  test('escape closes unsaved', () => {
    let closed: boolean | null = null;
    const { wizard } = makeWizard({ onClose: (s) => (closed = s) });
    wizard.escape();
    expect(closed).toBe(false);
  });

  test('modelLabel includes owner when present', () => {
    expect(modelLabel({ id: 'a', owned_by: 'b' } as ModelInfo)).toBe('a  (b)');
    expect(modelLabel({ id: 'a' } as ModelInfo)).toBe('a');
  });
});
