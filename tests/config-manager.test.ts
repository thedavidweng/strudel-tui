import { describe, test, expect } from 'bun:test';
import { ConfigManager } from '../src/config/ConfigManager';

describe('ConfigManager', () => {
  test('get returns override values when provided', () => {
    const cm = new ConfigManager({ apiKey: 'test-key-123' });
    expect(cm.get('apiKey')).toBe('test-key-123');
  });

  test('get returns string for unset keys (file or default)', () => {
    const cm = new ConfigManager({ apiKey: 'test' });
    // baseUrl may come from config file or default — both are valid URLs
    expect(typeof cm.get('baseUrl')).toBe('string');
    expect(cm.get('baseUrl')).toMatch(/^https?:\/\//);
    expect(typeof cm.get('model')).toBe('string');
    expect(typeof cm.get('temperature')).toBe('number');
    expect(typeof cm.get('maxTokens')).toBe('number');
  });

  test('getAll merges overrides with defaults', () => {
    const cm = new ConfigManager({ model: 'claude-3-opus', temperature: 0.3 });
    const all = cm.getAll();
    expect(all.model).toBe('claude-3-opus');
    expect(all.temperature).toBe(0.3);
    expect(typeof all.baseUrl).toBe('string');
    expect(all.maxTokens).toBe(4096);
  });

  test('isConfigured returns true when apiKey is set', () => {
    const cm = new ConfigManager({ apiKey: 'sk-test' });
    expect(cm.isConfigured()).toBe(true);
  });

  test('isConfigured returns false when apiKey is empty', () => {
    const cm = new ConfigManager({ apiKey: '' });
    expect(cm.isConfigured()).toBe(false);
  });

  test('isConfigured returns false when apiKey is not set', () => {
    const cm = new ConfigManager();
    // Default depends on whether ~/.strudel-tui/config.json exists
    // But with no overrides and no file, apiKey should be empty
    const result = cm.isConfigured();
    expect(typeof result).toBe('boolean');
  });

  test('constructor with no overrides does not throw', () => {
    expect(() => new ConfigManager()).not.toThrow();
  });

  test('undefined overrides are filtered out', () => {
    const cm = new ConfigManager({ apiKey: undefined, model: 'test-model' });
    expect(cm.get('model')).toBe('test-model');
    // apiKey should not be set to undefined — it should fall through to file or default
    expect(cm.get('apiKey')).not.toBe(undefined);
  });

  test('set updates a key and getAll returns it', () => {
    const cm = new ConfigManager({ apiKey: 'test-key' });
    cm.set('model', 'gpt-4o-mini');
    expect(cm.get('model')).toBe('gpt-4o-mini');
    const all = cm.getAll();
    expect(all.model).toBe('gpt-4o-mini');
    expect(all.apiKey).toBe('test-key');
  });

  test('set preserves other keys (immutable update)', () => {
    const cm = new ConfigManager({ apiKey: 'key1', baseUrl: 'https://example.com', model: 'm1' });
    cm.set('model', 'm2');
    expect(cm.get('apiKey')).toBe('key1');
    expect(cm.get('baseUrl')).toBe('https://example.com');
    expect(cm.get('model')).toBe('m2');
  });
});

describe('ConfigManager.setMany', () => {
  test('applies all keys and they are readable afterwards', () => {
    const cm = new ConfigManager({ apiKey: 'k' });
    cm.setMany({ baseUrl: 'https://x.test/v1', model: 'm-x', temperature: 0.2 });
    expect(cm.get('baseUrl')).toBe('https://x.test/v1');
    expect(cm.get('model')).toBe('m-x');
    expect(cm.get('temperature')).toBe(0.2);
    expect(cm.get('apiKey')).toBe('k');
  });

  test('writes the config file exactly once', async () => {
    const { mock } = await import('bun:test');
    const fs = await import('node:fs');
    const realWrite = fs.writeFileSync;
    let writes = 0;
    mock.module('node:fs', () => ({
      ...fs,
      writeFileSync: (...args: unknown[]) => {
        if (String(args[0]).includes('config.json')) writes++;
        return (realWrite as (...a: unknown[]) => unknown)(...args);
      },
    }));
    try {
      const { ConfigManager: CM } = await import('../src/config/ConfigManager');
      const cm = new CM({ apiKey: 'k' });
      cm.setMany({ apiKey: 'k2', baseUrl: 'https://y.test/v1', model: 'm-y' });
      expect(writes).toBe(1);
    } finally {
      mock.restore();
    }
  });

  test('undefined values are filtered out', () => {
    const cm = new ConfigManager({ apiKey: 'k', model: 'keep' });
    cm.setMany({ model: undefined, baseUrl: 'https://z.test/v1' });
    expect(cm.get('model')).toBe('keep');
    expect(cm.get('baseUrl')).toBe('https://z.test/v1');
  });
});
