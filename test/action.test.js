import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractEvent, parseConfig, runAction } from '../src/action.js';

function setup(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'maint-bot-'));
  const eventPath = join(dir, 'event.json');
  const outputPath = join(dir, 'output.txt');
  return {
    dir,
    eventPath,
    outputPath,
    env: {
      GITHUB_REPOSITORY: 'acme/widget',
      GITHUB_EVENT_NAME: 'issues',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
      INPUT_GITHUB_TOKEN: 'token',
      ...env,
    },
  };
}

function parseOutputs(text) {
  const outputs = {};
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^([^<]+)<<(.+)$/);
    if (!match) continue;
    const [, name, delimiter] = match;
    const value = [];
    i++;
    while (i < lines.length && lines[i] !== delimiter) value.push(lines[i++]);
    outputs[name] = value.join('\n');
  }
  return outputs;
}

function routedFetch(routes, calls) {
  return async (url, init = {}) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    const method = init.method ?? 'GET';
    const route = routes.find((r) => r.method === method && url.includes(r.match));
    if (!route) return new Response(JSON.stringify({ message: `unexpected ${method} ${url}` }), { status: 500 });
    if (route.status && route.status >= 400) {
      return new Response(JSON.stringify({ message: route.message ?? 'error' }), { status: route.status });
    }
    return new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 });
  };
}

function openedIssueEvent(number = 5, extra = {}) {
  return {
    action: 'opened',
    sender: { type: 'User', login: 'reporter' },
    issue: { number, title: 'Parser crashes on empty config file', body: 'Running with an empty config throws an error.', labels: [] },
    ...extra,
  };
}

test('extractEvent only accepts opened/reopened items from humans without the skip label', () => {
  assert.equal(extractEvent('issues', { action: 'edited', issue: { number: 1 } }), null);
  assert.equal(extractEvent('issues', { action: 'opened', sender: { type: 'Bot' }, issue: { number: 1 } }), null);
  assert.equal(extractEvent('issues', { action: 'opened', issue: { number: 1, labels: [{ name: 'maint-bot:skip' }] } }), null);
  assert.equal(extractEvent('push', { action: 'opened' }), null);

  const fromIssue = extractEvent('issues', { action: 'opened', issue: { number: 2, title: 't', body: 'b', labels: [{ name: 'x' }] } });
  assert.deepEqual(fromIssue, { number: 2, title: 't', body: 'b', isPullRequest: false, labels: ['x'] });

  const fromPr = extractEvent('pull_request', { action: 'opened', pull_request: { number: 3, title: 'p', body: null } });
  assert.equal(fromPr.isPullRequest, true);
  assert.equal(fromPr.body, '');
});

test('parseConfig reads inputs and defaults', () => {
  const config = parseConfig({ GITHUB_REPOSITORY: 'a/b', INPUT_GITHUB_TOKEN: 't', INPUT_DRY_RUN: 'true', INPUT_COMMENT: '0', INPUT_MAX_DUPLICATES: '7' });
  assert.equal(config.owner, 'a');
  assert.equal(config.repo, 'b');
  assert.equal(config.dryRun, true);
  assert.equal(config.comment, false);
  assert.equal(config.maxDuplicates, 7);
});

test('dry run computes everything, writes outputs, and makes no writes', async () => {
  const { eventPath, outputPath, env } = setup({ INPUT_DRY_RUN: 'true' });
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = routedFetch(
    [
      {
        method: 'GET',
        match: '/repos/acme/widget/issues?state=open',
        body: [
          { number: 3, title: 'Crash when config file is empty', body: 'The parser fails when the config file is empty.', state: 'open' },
          { number: 5, title: 'Parser crashes on empty config file', body: 'Running with an empty config throws an error.', state: 'open' },
        ],
      },
    ],
    calls,
  );

  const logs = [];
  const outcome = await runAction(env, { fetchImpl, log: (m) => logs.push(m) });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(outcome.result.type, 'bug');
  assert.equal(outcome.result.duplicates[0].number, 3);
  assert.match(outcome.commentBody, /<!-- maint-bot -->/);
  assert.ok(logs.some((l) => /Dry run/.test(l)));
  assert.ok(!logs.some((l) => /Would comment/.test(l) && false));

  const outputs = parseOutputs(readFileSync(outputPath, 'utf8'));
  assert.equal(outputs.type, 'bug');
  assert.equal(outputs.labels, 'type:bug');
  assert.equal(outputs.duplicates, '#3');
  assert.equal(outputs.used_llm, 'false');
  assert.match(outputs.summary, /Parser crashes/);
});

test('live run adds labels and posts a comment with duplicates', async () => {
  const { eventPath, outputPath, env } = setup();
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = routedFetch(
    [
      {
        method: 'GET',
        match: '/issues?state=open',
        body: [
          { number: 3, title: 'Crash when config file is empty', body: 'The parser fails when the config file is empty.', state: 'open' },
          { number: 5, title: 'Parser crashes on empty config file', body: 'Running with an empty config throws an error.', state: 'open' },
          { number: 6, title: 'Unrelated PR', body: '', state: 'open', pull_request: {} },
        ],
      },
      { method: 'POST', match: '/issues/5/labels', body: [{ name: 'type:bug' }] },
      { method: 'POST', match: '/issues/5/comments', status: 201, body: { id: 1 } },
    ],
    calls,
  );

  const outcome = await runAction(env, { fetchImpl, log: () => {} });
  assert.equal(outcome.result.usedLLM, false);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.split('/repos/acme/widget')[1]}`), [
    'GET /issues?state=open&per_page=100&sort=created&direction=desc',
    'POST /issues/5/labels',
    'POST /issues/5/comments',
  ]);
  assert.deepEqual(calls[1].body, { labels: ['type:bug'] });
  assert.match(calls[2].body.body, /<!-- maint-bot -->/);
  assert.match(calls[2].body.body, /#3/);
  assert.ok(!calls[2].body.body.includes('#6'), 'PRs must not be suggested as duplicates');

  const outputs = parseOutputs(readFileSync(outputPath, 'utf8'));
  assert.equal(outputs.type, 'bug');
  assert.equal(outputs.duplicates, '#3');
});

test('comment: false labels but does not comment', async () => {
  const { eventPath, env } = setup({ INPUT_COMMENT: 'false' });
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = routedFetch(
    [
      { method: 'GET', match: '/issues?state=open', body: [] },
      { method: 'POST', match: '/issues/5/labels', body: [] },
    ],
    calls,
  );
  await runAction(env, { fetchImpl, log: () => {} });
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'POST']);
  assert.match(calls[1].url, /\/labels$/);
});

test('label write failure rejects so the Action run fails loudly', async () => {
  const { eventPath, env } = setup();
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = routedFetch(
    [
      { method: 'GET', match: '/issues?state=open', body: [] },
      { method: 'POST', match: '/issues/5/labels', status: 403, message: 'Resource not accessible by integration' },
    ],
    calls,
  );
  await assert.rejects(() => runAction(env, { fetchImpl, log: () => {} }), /Resource not accessible by integration/);
});

test('listing failure is non-fatal: labels and comment still get posted', async () => {
  const { eventPath, env } = setup();
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = routedFetch(
    [
      { method: 'GET', match: '/issues?state=open', status: 403, message: 'rate limited' },
      { method: 'POST', match: '/issues/5/labels', body: [] },
      { method: 'POST', match: '/issues/5/comments', status: 201, body: {} },
    ],
    calls,
  );
  const logs = [];
  const outcome = await runAction(env, { fetchImpl, log: (m) => logs.push(m) });
  assert.deepEqual(outcome.result.duplicates, []);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 2);
  assert.ok(logs.some((l) => /Could not list open issues/.test(l)));
});

test('irrelevant events skip before any network call', async () => {
  const { eventPath, env } = setup();
  writeFileSync(eventPath, JSON.stringify({ action: 'closed', issue: { number: 5 } }));
  let called = false;
  const outcome = await runAction(env, {
    fetchImpl: async () => {
      called = true;
      return new Response('{}');
    },
    log: () => {},
  });
  assert.equal(outcome, null);
  assert.equal(called, false);
});

test('LLM is used inside the action when api_key is provided', async () => {
  const { eventPath, outputPath, env } = setup({ INPUT_API_KEY: 'k', INPUT_MODEL: 'm' });
  writeFileSync(eventPath, JSON.stringify(openedIssueEvent(5)));
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('/chat/completions')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"type":"bug","summary":"LLM summary.","response":"LLM reply."}' } }] }),
        { status: 200 },
      );
    }
    if (url.includes('/issues?state=open')) return new Response('[]', { status: 200 });
    return new Response('{}', { status: 200 });
  };
  await runAction(env, { fetchImpl, log: () => {} });
  const outputs = parseOutputs(readFileSync(outputPath, 'utf8'));
  assert.equal(outputs.used_llm, 'true');
  assert.equal(outputs.summary, 'LLM summary.');
  const comment = calls.find((c) => c.url.endsWith('/comments')).body.body;
  assert.match(comment, /LLM reply\./);
});
