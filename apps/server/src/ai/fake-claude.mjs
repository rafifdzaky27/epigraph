#!/usr/bin/env node
// Stands in for the `claude` program in tests. Plays `scenario.json` from CLAUDE_CONFIG_DIR and writes what it
// was given to `seen.json` there.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.env.CLAUDE_CONFIG_DIR;
const scenario = JSON.parse(readFileSync(join(folder, 'scenario.json'), 'utf8'));
const note = (name, value) => writeFileSync(join(folder, name), JSON.stringify(value));

if (process.argv[2] === 'auth') {
  if (scenario.login) process.stdout.write(JSON.stringify(scenario.login));
  process.exit(scenario.login ? 0 : 1);
}

process.on('SIGTERM', () => {
  note('sigterm.json', true);
  if (!scenario.ignoreSigterm) process.exit(143);
});

const seen = { args: process.argv.slice(2), env: process.env, cwd: process.cwd(), files: readdirSync('.') };
if (scenario.readInput !== false) {
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
  seen.input = input;
}
note('seen.json', { ...seen, pid: process.pid });

if (scenario.helper) {
  // A program that ignores SIGTERM and keeps the output open.
  const code = "process.on('SIGTERM', () => {}); console.log('{}'); setInterval(() => {}, 1000)";
  const helper = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ready) => helper.stdout.once('data', ready));
  note('helper.json', helper.pid);
  helper.stdout.destroy();
  helper.unref();
}

if (scenario.stderrBytes) process.stderr.write('x'.repeat(scenario.stderrBytes));
for (const line of scenario.lines) {
  process.stdout.write(typeof line === 'string' ? line : `${JSON.stringify(line)}\n`);
}
if (scenario.endlessLine) {
  const more = () => {
    while (process.stdout.write('x'.repeat(1_000_000)));
    process.stdout.once('drain', more);
  };
  more();
}
if (scenario.hang) setInterval(() => undefined, 1_000);
else process.exitCode = scenario.exitCode ?? 0;
