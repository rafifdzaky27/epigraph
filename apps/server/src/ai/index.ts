import { DRAWINGS_WAIT_FROM } from '@epigraph/shared';
import type { Config, EngineKind } from '../config';
import { ClaudeCliEngine } from './claude-cli-engine';
import { CodexCli } from './codex-cli';
import { CodexEngine } from './codex-engine';
import type { AiEngine } from './engine';
import { FakeEngine } from './fake-engine';

export { ClaudeCliEngine, type ClaudeCliOptions } from './claude-cli-engine';
export { CodexCli, execArgs, jsonLines } from './codex-cli';
export { CodexEngine, type CodexEngineOptions } from './codex-engine';
export type * from './engine';
export { FakeEngine, type FakeEngineOptions } from './fake-engine';

export interface Engines {
  engine: AiEngine;
  /** The same object as `engine` when one service does both, so that they share its limits. */
  drawingEngine: AiEngine;
  /** For drawing, which uses the same login. */
  codex: CodexCli | null;
}

/** The AI services of the configuration. A new one needs a class with `AiEngine` and a line here. */
export const createEngines = ({ engine, drawingEngine, ...config }: Config['ai']): Engines => {
  const codex = config.codex && new CodexCli({ home: config.codex.home });
  const create = (kind: EngineKind): AiEngine => {
    if (kind === 'cli' && config.claudeConfigDir) {
      return new ClaudeCliEngine({ configDir: config.claudeConfigDir, models: config.models });
    }
    if (kind === 'codex' && codex && config.codex) {
      return new CodexEngine(codex, { models: config.codex.models, holdsAt: DRAWINGS_WAIT_FROM });
    }
    return new FakeEngine();
  };
  const first = create(engine);
  return { engine: first, drawingEngine: drawingEngine === engine ? first : create(drawingEngine), codex };
};
