import type { Config } from '../config';
import { ClaudeCliEngine } from './claude-cli-engine';
import type { AiEngine } from './engine';
import { FakeEngine } from './fake-engine';

export { ClaudeCliEngine, type ClaudeCliOptions } from './claude-cli-engine';
export type * from './engine';
export { FakeEngine, type FakeEngineOptions } from './fake-engine';

export const createEngine = (config: Config['ai']): AiEngine =>
  config.engine === 'cli' && config.claudeConfigDir
    ? new ClaudeCliEngine({ configDir: config.claudeConfigDir, models: config.models })
    : new FakeEngine();
