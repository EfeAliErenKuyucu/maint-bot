/**
 * GitHub Action entrypoint logic. `index.js` is a thin wrapper around this so
 * the whole flow can be tested without spawning a process.
 */

import { readFileSync, appendFileSync } from 'node:fs';
import { triage } from './triage.js';
import { createClient } from './github.js';
import { renderComment } from './summarize.js';

const HANDLED_ACTIONS = new Set(['opened', 'reopened']);
const SKIP_LABEL = 'maint-bot:skip';

function envFlag(env, name, defaultValue) {
  const value = env[name];
  if (value == null || value === '') return defaultValue;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

/**
 * Extract the triage input from a GitHub webhook event.
 * Returns null when the event is not one the bot should act on.
 *
 * @param {string} eventName
 * @param {any} event
 */
export function extractEvent(eventName, event) {
  if (!event || !HANDLED_ACTIONS.has(event.action)) return null;

  let item = null;
  let isPullRequest = false;
  if (eventName === 'issues' && event.issue) {
    item = event.issue;
  } else if (eventName === 'pull_request' && event.pull_request) {
    item = event.pull_request;
    isPullRequest = true;
  }
  if (!item || item.number == null) return null;
  if (event.sender?.type === 'Bot') return null;

  const labelNames = (item.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
  if (labelNames.includes(SKIP_LABEL)) return null;

  return {
    number: item.number,
    title: item.title ?? '',
    body: item.body ?? '',
    isPullRequest,
    labels: labelNames,
  };
}

/**
 * @param {Record<string, string|undefined>} env
 */
export function parseConfig(env) {
  const repository = env.GITHUB_REPOSITORY ?? '';
  const [owner, repo] = repository.split('/');
  return {
    owner,
    repo,
    token: env.INPUT_GITHUB_TOKEN ?? env.GITHUB_TOKEN ?? '',
    eventName: env.GITHUB_EVENT_NAME ?? '',
    eventPath: env.GITHUB_EVENT_PATH ?? '',
    apiKey: env.INPUT_API_KEY || undefined,
    model: env.INPUT_MODEL || undefined,
    baseUrl: env.INPUT_BASE_URL || undefined,
    dryRun: envFlag(env, 'INPUT_DRY_RUN', false),
    comment: envFlag(env, 'INPUT_COMMENT', true),
    maxDuplicates: Math.max(0, Number.parseInt(env.INPUT_MAX_DUPLICATES ?? '3', 10) || 0),
    outputFile: env.GITHUB_OUTPUT ?? '',
  };
}

function setOutput(env, name, value) {
  if (!env.GITHUB_OUTPUT) return;
  const text = String(value ?? '');
  const delimiter = `EOF_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  appendFileSync(env.GITHUB_OUTPUT, `${name}<<${delimiter}\n${text}\n${delimiter}\n`, 'utf8');
}

/**
 * Run one action invocation.
 *
 * @param {Record<string, string|undefined>} [env]
 * @param {{ fetchImpl?: typeof fetch, log?: (message: string) => void, readFile?: (path: string) => string, triageFn?: typeof triage }} [deps]
 */
export async function runAction(env = process.env, deps = {}) {
  const log = deps.log ?? ((message) => console.log(message));
  const readFile = deps.readFile ?? ((path) => readFileSync(path, 'utf8'));
  const config = parseConfig(env);

  if (!config.eventPath) throw new Error('GITHUB_EVENT_PATH is not set');
  const event = JSON.parse(readFile(config.eventPath));
  const input = extractEvent(config.eventName || event.eventName || '', event);

  if (!input) {
    log('[maint-bot] Not an opened/reopened issue or pull request (or skipped) — nothing to do.');
    return null;
  }
  if (!config.owner || !config.repo) throw new Error('GITHUB_REPOSITORY must be in "owner/repo" form');
  if (!config.token) throw new Error('An input github_token (or GITHUB_TOKEN) is required');
  if (config.dryRun) log(`[maint-bot] Dry run: no labels or comments will be written.`);

  const github = createClient({ token: config.token, fetchImpl: deps.fetchImpl });

  let existingIssues = [];
  try {
    existingIssues = await github.listOpenIssues(config.owner, config.repo);
  } catch (error) {
    // Duplicate detection is best-effort: a fork PR with a read-only token should still get labels/summary.
    log(`[maint-bot] Could not list open issues, skipping duplicate detection: ${error.message}`);
  }

  const triageFn = deps.triageFn ?? triage;
  const result = await triageFn(
    { ...input, existingIssues },
    {
      apiKey: config.apiKey,
      model: config.model,
      baseUrl: config.baseUrl,
      maxDuplicates: config.maxDuplicates,
      fetchImpl: deps.fetchImpl,
    },
  );

  const commentBody = renderComment(result);
  const duplicateRefs = result.duplicates.map((d) => (d.number != null ? `#${d.number}` : d.title));

  if (config.dryRun) {
    log(`[maint-bot] Would add labels: ${result.labels.join(', ')}`);
    if (result.duplicates.length) log(`[maint-bot] Possible duplicates: ${duplicateRefs.join(', ')}`);
    if (config.comment) log(`[maint-bot] Would comment:\n${commentBody}`);
  } else {
    await github.addLabels(config.owner, config.repo, input.number, result.labels);
    log(`[maint-bot] Added labels to #${input.number}: ${result.labels.join(', ')}`);

    // Only comment when there is something worth saying: always with a duplicate or a security flag,
    // otherwise still comment so the reporter gets the suggested response.
    if (config.comment) {
      await github.createComment(config.owner, config.repo, input.number, commentBody);
      log(`[maint-bot] Commented on #${input.number}`);
    }
  }

  setOutput(env, 'type', result.type);
  setOutput(env, 'labels', result.labels.join(','));
  setOutput(env, 'duplicates', duplicateRefs.join(','));
  setOutput(env, 'summary', result.summary);
  setOutput(env, 'used_llm', String(result.usedLLM));

  log(
    `[maint-bot] #${input.number} -> type=${result.type} labels=${result.labels.join(',')} ` +
      `duplicates=${duplicateRefs.length ? duplicateRefs.join(',') : 'none'} llm=${result.usedLLM}` +
      (result.llmError ? ` (llm error: ${result.llmError})` : ''),
  );
  return { result, commentBody, config };
}
