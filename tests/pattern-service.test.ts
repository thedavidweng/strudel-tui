import { describe, test, expect } from 'bun:test';
import { PatternService } from '../src/pattern/PatternService';
import { PatternOwner } from '../src/pattern/PatternOwner';

describe('PatternService', () => {
  test('create starts with the initial pattern', () => {
    const svc = PatternService.create('s("bd sn")');
    expect(svc.current).toBe('s("bd sn")');
  });

  test('validateAndSet adopts valid code', () => {
    const svc = PatternService.create('');
    expect(svc.validateAndSet('s("bd")', 'Invalid pattern')).toBeNull();
    expect(svc.current).toBe('s("bd")');
  });

  test('validateAndSet rejects invalid code with the prefix', () => {
    const svc = PatternService.create('');
    const err = svc.validateAndSet('s("bd', 'Invalid pattern');
    expect(err).toContain('Invalid pattern');
    expect(svc.current).toBe('');
  });

  test('validateAndSetResult returns structured success and failure', () => {
    const svc = PatternService.create('');
    expect(svc.validateAndSetResult('s("bd")', 'Invalid pattern')).toEqual({ ok: true });
    const invalid = svc.validateAndSetResult('s("bd', 'Invalid pattern');
    expect(invalid.ok).toBe(false);
    if (invalid.ok === false) expect(invalid.error).toContain('Invalid pattern');
  });

  test('generate sets a deterministic pattern from the seed', () => {
    const svc = PatternService.create('');
    const a = svc.generate('a drum beat');
    expect(a.length).toBeGreaterThan(0);
    expect(svc.current).toBe(a);
  });

  test('edit applies heuristics and returns null when nothing applies', () => {
    const svc = PatternService.create('s("bd sn")');
    const edited = svc.edit('make it faster');
    expect(edited).toContain('fast');
    expect(svc.edit('zzzz unrelated')).toBeNull();
  });

  test('undo/redo walk the history', () => {
    const svc = PatternService.create('first');
    svc.set('second');
    expect(svc.undo()).toBe('first');
    expect(svc.redo()).toBe('second');
    expect(svc.redo()).toBeUndefined();
  });

  test('fromOwner shares state with an existing owner', () => {
    const owner = new PatternOwner('shared');
    const svc = PatternService.fromOwner(owner);
    svc.set('updated');
    expect(owner.currentPattern).toBe('updated');
    owner.set('externally');
    expect(svc.current).toBe('externally');
  });

  test('validate reports errors for bad code', () => {
    const svc = PatternService.create('');
    expect(svc.validate('s("bd sn")').valid).toBe(true);
    expect(svc.validate('s("bd sn"').valid).toBe(false);
  });

  test('save and load round-trip through the user pattern dir', async () => {
    const svc = PatternService.create('s("bd sn hh")');
    const name = `test-svc-${Date.now()}`;
    await svc.save(name);
    const svc2 = PatternService.create('');
    const code = await svc2.load(name);
    expect(code).toBe('s("bd sn hh")');
    expect(svc2.current).toBe('s("bd sn hh")');
  });

  test('loadResult returns structured success and failure', async () => {
    const svc = PatternService.create('s("bd hh")');
    const name = `test-load-result-${Date.now()}`;
    await svc.save(name);

    const svc2 = PatternService.create('');
    expect(await svc2.loadResult(name)).toEqual({ ok: true, code: 's("bd hh")' });
    const missing = await svc2.loadResult(`${name}-missing`);
    expect(missing.ok).toBe(false);
    if (missing.ok === false) expect(missing.error).toContain('No pattern named');
  });
});
