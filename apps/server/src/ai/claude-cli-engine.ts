import { notImplemented } from '../http/not-implemented';
import type { AiEngine, AiRequest, AiResult, EngineStatus } from './engine';

/** Runs `claude -p` with every tool off and its own login folder. */
export class ClaudeCliEngine implements AiEngine {
  readonly name = 'claude-cli';
  readonly configDir: string;

  constructor(options: { configDir: string }) {
    this.configDir = options.configDir;
  }

  run<T>(_request: AiRequest<T>): Promise<AiResult<T>> {
    return notImplemented('ai ClaudeCliEngine');
  }

  status(): EngineStatus {
    return { state: 'unavailable', resetsAt: null, windows: [] };
  }
}
