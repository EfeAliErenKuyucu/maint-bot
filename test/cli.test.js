import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const bin = join(root, 'bin', 'maint-bot.js');
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME };

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], { cwd: root, env: cleanEnv, encoding: 'utf8' });
}

test('CLI triage --json runs offline with rules only', () => {
  const res = run(['triage', '--title', 'Parser crashes on empty config', '--body', 'It throws an error.', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const result = JSON.parse(res.stdout);
  assert.equal(result.type, 'bug');
  assert.deepEqual(result.labels, ['type:bug']);
  assert.equal(result.usedLLM, false);
});

test('CLI triage --file + --existing finds duplicates and prints a comment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maint-bot-cli-'));
  const inputPath = join(dir, 'input.json');
  const existingPath = join(dir, 'existing.json');
  writeFileSync(
    inputPath,
    JSON.stringify({ number: 9, title: 'Crash when config file is empty', body: 'The parser fails on an empty config.' }),
  );
  writeFileSync(
    existingPath,
    JSON.stringify([{ number: 3, title: 'Parser crashes on empty config file', body: 'Throws an error with empty config.', state: 'open' }]),
  );

  const res = run(['triage', '--file', inputPath, '--existing', existingPath, '--comment']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /<!-- maint-bot -->/);
  assert.match(res.stdout, /#3/);
});

test('CLI help and version work', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /maint-bot triage/);
  const version = run(['--version']);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('CLI rejects bad arguments without a stack trace', () => {
  const bad = run(['triage', '--threshold', 'abc', '--title', 'x']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /threshold/);
  assert.ok(!/\n\s+at /.test(bad.stderr), 'should not print a stack trace');
});
