/**
 * Minimal GitHub REST client (no dependencies, works with GitHub Enterprise
 * via GITHUB_API_URL).
 */

const DEFAULT_API_URL = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

/**
 * @param {{ token: string, baseUrl?: string, fetchImpl?: typeof fetch }} options
 */
export function createClient({ token, baseUrl, fetchImpl } = {}) {
  const apiUrl = (baseUrl ?? process.env.GITHUB_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, '');
  const doFetch = fetchImpl ?? globalThis.fetch;

  async function request(method, path, body) {
    const response = await doFetch(`${apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'maint-bot',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!response.ok) {
      let detail = text.slice(0, 300);
      try {
        detail = JSON.parse(text).message ?? detail;
      } catch {
        /* keep raw text */
      }
      throw new GitHubError(`${method} ${path} failed (HTTP ${response.status}): ${detail}`, response.status);
    }
    return text ? JSON.parse(text) : null;
  }

  return {
    request,
    /** Open issues only (pull requests are filtered out, as GitHub returns both). */
    async listOpenIssues(owner, repo) {
      const items = await request('GET', `/repos/${owner}/${repo}/issues?state=open&per_page=100&sort=created&direction=desc`);
      return (Array.isArray(items) ? items : [])
        .filter((item) => !item.pull_request)
        .map((item) => ({
          number: item.number,
          title: item.title ?? '',
          body: item.body ?? '',
          state: item.state ?? 'open',
        }));
    },
    async addLabels(owner, repo, issueNumber, labels) {
      return request('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/labels`, { labels });
    },
    async createComment(owner, repo, issueNumber, body) {
      return request('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/comments`, { body });
    },
  };
}
