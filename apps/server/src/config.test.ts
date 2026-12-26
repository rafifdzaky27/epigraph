import { describe, expect, it } from 'vitest';
import { createEngines } from './ai/index';
import { loadConfig } from './config';

const base = { DATA_DIR: '/data' };

describe('choosing the AI', () => {
  it('uses one service for everything unless drawings have their own', () => {
    const same = createEngines(loadConfig({ ...base, AI_ENGINE: 'cli', CLAUDE_CONFIG_DIR: '/claude' }).ai);
    expect(same.engine.name).toBe('claude-cli');
    expect(same.drawingEngine).toBe(same.engine);
    expect(same.codex).toBeNull();

    const env = { ...base, AI_ENGINE: 'cli', CLAUDE_CONFIG_DIR: '/claude', CODEX_HOME: '/codex' };
    const apart = createEngines(loadConfig({ ...env, DRAWING_AI_ENGINE: 'codex' }).ai);
    expect([apart.engine.name, apart.drawingEngine.name]).toEqual(['claude-cli', 'codex']);

    const other = createEngines(loadConfig({ ...env, AI_ENGINE: 'codex' }).ai);
    expect(other.engine.name).toBe('codex');
    expect(other.drawingEngine).toBe(other.engine);
  });

  it('names what is missing', () => {
    expect(() => loadConfig({ ...base, DRAWING_AI_ENGINE: 'codex' })).toThrow('CODEX_HOME');
    expect(() => loadConfig({ ...base, DRAWING_AI_ENGINE: 'cli' })).toThrow('CLAUDE_CONFIG_DIR');
  });
});
