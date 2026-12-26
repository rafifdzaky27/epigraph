#!/usr/bin/env node
// Stands in for the `codex` program in tests. Plays `scenario.json` from CODEX_HOME and writes what it was given
// to `seen.json` there.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const home = process.env.CODEX_HOME;
const scenario = JSON.parse(readFileSync(join(home, 'scenario.json'), 'utf8'));
const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

if (process.argv[2] === 'app-server') {
  let input = '';
  process.stdin.setEncoding('utf8').on('data', (chunk) => {
    input += chunk;
    if (!input.includes('account/rateLimits/read')) return;
    input = '';
    say({ id: 1, result: {} });
    say(
      scenario.limits ? { id: 2, result: { rateLimits: scenario.limits } } : { id: 2, error: scenario.error },
    );
  });
  // The real one goes on until its input ends.
  setInterval(() => undefined, 1_000);
} else {
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
  const folder = process.argv[process.argv.indexOf('--cd') + 1];
  const seen = { args: process.argv.slice(2), env: process.env, input, files: readdirSync(folder), folder };
  writeFileSync(join(home, 'seen.json'), JSON.stringify(seen));
  say({ type: 'thread.started', thread_id: 'thread-1' });
  if (scenario.picture) {
    const made = join(home, 'generated_images', 'thread-1');
    mkdirSync(made, { recursive: true });
    writeFileSync(join(made, 'exec-1.png'), Buffer.from(scenario.picture, 'base64'));
  }
  if (scenario.message) say({ type: 'error', message: scenario.message });
  if (scenario.stderr) process.stderr.write(scenario.stderr);
  if (scenario.hang) setInterval(() => undefined, 1_000);
  process.exitCode = scenario.picture ? 0 : 1;
}
