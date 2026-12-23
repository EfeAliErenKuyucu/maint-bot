/**
 * Deterministic summary and first-response drafting.
 * Used directly when no LLM key is configured, and as the fallback when an
 * LLM call fails. An LLM backend can override both fields.
 */

const RESPONSES = {
  bug: (kind) =>
    `Thanks for the report! Could you share the steps to reproduce, the expected vs actual behavior, and your environment (OS, version)? That will help us track this down quickly.`,
  feature: (kind) =>
    `Thanks for the suggestion! Could you describe the use case you have in mind and what a good outcome would look like? That helps us judge scope and priorities.`,
  docs: (kind) =>
    kind === 'pull_request'
      ? `Thanks for the documentation fix! Someone will review it shortly. If you can, link the page or code the change refers to.`
      : `Thanks for pointing this out! A link to the exact page and what you expected to read would help us fix it.`,
  question: (kind) =>
    `Thanks for the question! While you wait for a reply, could you share what you have already tried and the version you are running?`,
  security: (kind) =>
    `Thanks for flagging this. For security reports, please do not post exploit details publicly — follow the project's security policy (for example SECURITY.md) to report the issue privately so it can be fixed before disclosure.`,
  other: (kind) =>
    `Thanks for opening this! A maintainer will take a look. If you have not already, please add any context that would help us act on it.`,
};

/**
 * @param {string} text
 * @returns {string} first meaningful sentence, code and markdown stripped
 */
export function firstSentence(text = '') {
  const clean = String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  const match = clean.match(/^(.{1,220}?[.!?])(?:\s|$)/);
  const sentence = match ? match[1] : clean;
  return sentence.length > 240 ? `${sentence.slice(0, 237).trimEnd()}...` : sentence;
}

/**
 * @param {{ title?: string, body?: string, isPullRequest?: boolean }} input
 * @returns {{ summary: string, response: string }}
 */
export function draftSummary(input, type = 'other', duplicates = []) {
  const kind = input.isPullRequest ? 'pull_request' : 'issue';
  const title = (input.title ?? '').trim() || 'Untitled';
  const gist = firstSentence(input.body);
  const summary = gist
    ? `${input.isPullRequest ? 'PR' : 'Issue'}: ${title} — ${gist}`
    : `${input.isPullRequest ? 'PR' : 'Issue'}: ${title}`;
  const response = (RESPONSES[type] ?? RESPONSES.other)(kind);
  return { summary: truncate(summary, 320), response };
}

/**
 * @param {string} text
 * @param {number} max
 */
export function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3).trimEnd()}...`;
}

/**
 * Render the public comment posted on the issue or PR.
 * @param {{ summary: string, response: string, labels: string[], duplicates: Array<{number: any, title: string}> }} result
 */
export function renderComment(result) {
  const lines = ['<!-- maint-bot -->'];
  lines.push('### Maintainer triage', '');
  lines.push(result.summary, '');
  if (result.duplicates?.length) {
    lines.push('Possible duplicates to check:');
    for (const d of result.duplicates) {
      const ref = d.number != null ? `#${d.number}` : 'an existing item';
      lines.push(`- ${ref} — ${d.title}`);
    }
    lines.push('');
  }
  lines.push('<details><summary>Suggested first response</summary>', '', result.response, '', '</details>');
  return lines.join('\n');
}
