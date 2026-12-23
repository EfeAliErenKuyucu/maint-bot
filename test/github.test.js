import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, GitHubError } from '../src/github.js';

function mockFetch(responses, calls) {
  return async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), { status: next.status ?? 200 });
  };
}

test('listOpenIssues filters out pull requests and maps fields', async () => {
  const calls = [];
  const client = createClient({
    token: 't',
    baseUrl: 'https://api.example.test/',
    fetchImpl: mockFetch(
      [
        {
          body: [
            { number: 1, title: 'Real issue', body: 'body', state: 'open' },
            { number: 2, title: 'A PR', body: '', state: 'open', pull_request: { url: 'x' } },
          ],
        },
      ],
      calls,
    ),
  });

  const issues = await client.listOpenIssues('acme', 'widget');
  assert.equal(calls[0].url, 'https://api.example.test/repos/acme/widget/issues?state=open&per_page=100&sort=created&direction=desc');
  assert.equal(calls[0].init.headers.authorization, 'Bearer t');
  assert.deepEqual(issues, [{ number: 1, title: 'Real issue', body: 'body', state: 'open' }]);
});

test('addLabels posts JSON body and createComment returns server response', async () => {
  const calls = [];
  const client = createClient({
    token: 't',
    baseUrl: 'https://api.test',
    fetchImpl: mockFetch([{ body: [{ name: 'type:bug' }] }, { status: 201, body: { id: 9 } }], calls),
  });

  await client.addLabels('acme', 'widget', 5, ['type:bug']);
  const comment = await client.createComment('acme', 'widget', 5, 'hello');

  assert.equal(calls[0].url, 'https://api.test/repos/acme/widget/issues/5/labels');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { labels: ['type:bug'] });
  assert.equal(calls[1].url, 'https://api.test/repos/acme/widget/issues/5/comments');
  assert.deepEqual(JSON.parse(calls[1].init.body), { body: 'hello' });
  assert.deepEqual(comment, { id: 9 });
});

test('GitHub API errors surface status and message', async () => {
  const client = createClient({
    token: 't',
    baseUrl: 'https://api.test',
    fetchImpl: async () => new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), { status: 403 }),
  });
  await assert.rejects(
    () => client.addLabels('acme', 'widget', 1, ['x']),
    (error) => error instanceof GitHubError && error.status === 403 && /Resource not accessible by integration/.test(error.message),
  );
});

test('non-JSON error bodies are preserved as text', async () => {
  const client = createClient({
    token: 't',
    baseUrl: 'https://api.test',
    fetchImpl: async () => new Response('<html>bad gateway</html>', { status: 502 }),
  });
  await assert.rejects(() => client.listOpenIssues('a', 'b'), /HTTP 502.*bad gateway/);
});
