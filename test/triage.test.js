import { test } from 'node:test';
import assert from 'node:assert/strict';
import { triage, normalizeInput } from '../src/triage.js';
import { extractJson, resolveConfig } from '../src/llm.js';

function fakeFetch(payload, capture = {}) {
  return async (url, init) => {
    capture.url = url;
    capture.init = init;
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('triage with rules only produces labels, duplicates and response', async () => {
  const result = await triage(
    {
      number: 12,
      title: 'Parser crashes on empty config file',
      body: 'Running with an empty config throws an error.',
      existingIssues: [
        { number: 3, title: 'Crash when config file is empty', body: 'The parser fails when the config file is empty.' },
        { number: 4, title: 'Add dark mode', body: 'Would be nice.' },
      ],
    },
    { env: {}, fetchImpl: async () => { throw new Error('should not be called'); } },
  );

  assert.equal(result.type, 'bug');
  assert.deepEqual(result.labels, ['type:bug']);
  assert.equal(result.usedLLM, false);
  assert.equal(result.llmError, null);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.duplicates[0].number, 3);
  assert.match(result.summary, /^Issue: Parser crashes on empty config file/);
  assert.match(result.response, /steps to reproduce/);
  assert.match(result.response, /#3/);
});

test('triage uses the LLM when a key is available and keeps duplicates', async () => {
  const capture = {};
  const payload = {
    choices: [
      {
        message: {
          content:
            '```json\n{"type":"docs","summary":"The parser crashes when the config file is empty.","response":"Thanks! Could you share the config file and version?"}\n```',
        },
      },
    ],
  };
  const result = await triage(
    { number: 5, title: 'Parser crashes', body: 'error with empty config', existingIssues: [] },
    {
      env: {},
      apiKey: 'test-key',
      model: 'test-model',
      baseUrl: 'http://localhost:9/v1/',
      fetchImpl: fakeFetch(payload, capture),
    },
  );

  assert.equal(capture.url, 'http://localhost:9/v1/chat/completions');
  assert.equal(capture.init.headers.authorization, 'Bearer test-key');
  const sent = JSON.parse(capture.init.body);
  assert.equal(sent.model, 'test-model');
  assert.match(sent.messages[0].content, /untrusted/);
  assert.match(sent.messages[1].content, /<untrusted>/);

  assert.equal(result.usedLLM, true);
  assert.equal(result.type, 'docs');
  assert.deepEqual(result.labels, ['type:docs']);
  assert.equal(result.summary, 'The parser crashes when the config file is empty.');
  assert.match(result.response, /Could you share the config file/);
});

test('triage falls back to heuristics when the LLM endpoint errors', async () => {
  const result = await triage(
    { title: 'Feature request: dark mode', body: 'Would be nice.' },
    {
      env: {},
      apiKey: 'k',
      fetchImpl: async () => new Response('upstream down', { status: 503 }),
    },
  );
  assert.equal(result.usedLLM, false);
  assert.equal(result.type, 'feature');
  assert.match(result.llmError, /HTTP 503/);
  assert.match(result.response, /use case/);
});

test('triage falls back when the LLM returns an invalid type or garbage', async () => {
  for (const content of ['not json at all', '{"type":"banana","summary":"x","response":"y"}', '{"type":"bug"}']) {
    const result = await triage(
      { title: 'Typo in README', body: 'docs typo' },
      {
        env: {},
        apiKey: 'k',
        fetchImpl: fakeFetch({ choices: [{ message: { content } }] }),
      },
    );
    assert.equal(result.usedLLM, false);
    assert.equal(result.type, 'docs');
    assert.ok(result.llmError);
  }
});

test('normalizeInput tolerates missing fields and label objects', () => {
  const input = normalizeInput({ title: 42, labels: [{ name: 'a' }, 'b', null], existingIssues: 'nope' });
  assert.equal(input.title, '');
  assert.equal(input.body, '');
  assert.deepEqual(input.labels, ['a', 'b']);
  assert.deepEqual(input.existingIssues, []);
  assert.equal(input.isPullRequest, false);
});

test('resolveConfig prefers explicit options over environment over defaults', () => {
  assert.deepEqual(resolveConfig({ env: {} }), { apiKey: '', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' });
  assert.deepEqual(
    resolveConfig({ env: { OPENAI_API_KEY: 'o', MAINT_BOT_API_KEY: 'm', MAINT_BOT_BASE_URL: 'http://x/v1/', MAINT_BOT_MODEL: 'mm' } }),
    { apiKey: 'm', baseUrl: 'http://x/v1', model: 'mm' },
  );
  assert.equal(resolveConfig({ env: { MAINT_BOT_API_KEY: 'm' }, apiKey: 'explicit', model: 'x' }).apiKey, 'explicit');
});

test('extractJson handles fenced JSON and surrounding prose', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Here you go: {"a":{"b":2}} hope that helps'), { a: { b: 2 } });
  assert.equal(extractJson('nothing'), null);
});
