import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

test('index.js entrypoint runs end-to-end against a fake GitHub API', async () => {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && req.url.startsWith('/repos/acme/widget/issues?')) {
        res.end(JSON.stringify([{ number: 3, title: 'Crash when config file is empty', body: 'The parser fails when the config file is empty.', state: 'open' }]));
      } else if (req.method === 'POST') {
        res.statusCode = 201;
        res.end(JSON.stringify({ ok: true }));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: 'not found' }));
      }
    });
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;

  try {
    const dir = mkdtempSync(join(tmpdir(), 'maint-bot-e2e-'));
    const eventPath = join(dir, 'event.json');
    const outputPath = join(dir, 'output.txt');
    writeFileSync(
      eventPath,
      JSON.stringify({
        action: 'opened',
        sender: { type: 'User' },
        issue: { number: 5, title: 'Parser crashes on empty config file', body: 'Running with an empty config throws an error.', labels: [] },
      }),
    );

    const child = spawn(process.execPath, ['index.js'], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GITHUB_API_URL: `http://127.0.0.1:${port}`,
        GITHUB_REPOSITORY: 'acme/widget',
        GITHUB_EVENT_NAME: 'issues',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: outputPath,
        INPUT_GITHUB_TOKEN: 'test-token',
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const code = await new Promise((resolveExit) => child.on('close', resolveExit));

    assert.equal(code, 0, stderr);
    const posts = requests.filter((r) => r.method === 'POST');
    assert.equal(posts.length, 2);
    assert.match(posts[0].url, /\/issues\/5\/labels$/);
    assert.deepEqual(posts[0].body, { labels: ['type:bug'] });
    assert.match(posts[1].url, /\/issues\/5\/comments$/);
    assert.match(posts[1].body.body, /<!-- maint-bot -->/);
    assert.match(posts[1].body.body, /#3/);

    const output = readFileSync(outputPath, 'utf8');
    assert.match(output, /type<<[\s\S]*\nbug\n/);
    assert.match(output, /labels<<[\s\S]*\ntype:bug\n/);
    assert.match(output, /used_llm<<[\s\S]*\nfalse\n/);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});
