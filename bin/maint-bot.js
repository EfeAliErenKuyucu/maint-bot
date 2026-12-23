#!/usr/bin/env node
/**
 * maint-bot CLI — run triage locally before you turn the Action on, or wire it
 * into any script. Zero dependencies.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { triage } from '../src/triage.js';
import { renderComment } from '../src/summarize.js';
import { resolveConfig } from '../src/llm.js';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));

const HELP = `maint-bot ${pkg.version} — triage issues and pull requests

Usage:
  maint-bot triage --file input.json [options]
  maint-bot triage --title "..." [--body "..."] [--existing issues.json] [options]
  maint-bot --help | --version

triage options:
  --title <text>        Issue or PR title
  --body <text>         Issue or PR body
  --body-file <path>    Read body from a file
  --file <path>         Read { title, body, isPullRequest, number, existingIssues } as JSON
  --existing <path>     JSON array of existing issues: [{ number, title, body, state }]
  --pull-request        Treat the item as a pull request
  --json                Print the full result as JSON
  --comment             Print the GitHub comment that would be posted
  --no-llm              Force the deterministic heuristic path even if an API key is set
  --model <name>        LLM model (default: $MAINT_BOT_MODEL or gpt-4o-mini)
  --base-url <url>      OpenAI-compatible API base (default: $MAINT_BOT_BASE_URL or https://api.openai.com/v1)
  --threshold <0-1>     Duplicate similarity threshold (default: 0.35)
  --max-duplicates <n>  Maximum duplicate suggestions (default: 3)

Environment:
  MAINT_BOT_API_KEY (or OPENAI_API_KEY) enables LLM-enhanced summaries.
  Without a key, everything still works using rules only.
`;

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (name === 'help' || name === 'version' || name === 'json' || name === 'pull-request' || name === 'no-llm' || name === 'llm' || name === 'comment') {
      flags[name] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value == null || value.startsWith('--')) throw new Error(`Missing value for --${name}`);
    flags[name] = value;
    i++;
  }
  return { flags, positional };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`maint-bot: ${error.message}\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  const { flags, positional } = parsed;

  if (flags.version) {
    console.log(pkg.version);
    return;
  }
  if (flags.help || positional.length === 0) {
    console.log(HELP);
    return;
  }
  if (positional[0] !== 'triage') {
    console.error(`maint-bot: unknown command "${positional[0]}"\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }

  let input = {};
  if (flags.file) input = { ...readJson(flags.file) };
  if (flags.title != null) input.title = flags.title;
  if (flags.body != null) input.body = flags.body;
  if (flags['body-file']) input.body = readFileSync(flags['body-file'], 'utf8');
  if (flags['pull-request']) input.isPullRequest = true;
  if (flags.existing) {
    const existing = readJson(flags.existing);
    input.existingIssues = Array.isArray(existing) ? existing : existing.issues ?? [];
  }

  const options = {
    useLLM: !flags['no-llm'],
    model: flags.model,
    baseUrl: flags['base-url'],
  };
  if (flags.threshold != null) {
    const threshold = Number(flags.threshold);
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new Error('--threshold must be a number between 0 and 1');
    options.threshold = threshold;
  }
  if (flags['max-duplicates'] != null) {
    const max = Number.parseInt(flags['max-duplicates'], 10);
    if (!Number.isInteger(max) || max < 0) throw new Error('--max-duplicates must be a non-negative integer');
    options.maxDuplicates = max;
  }

  const config = resolveConfig(options);
  if (options.useLLM && config.apiKey) console.error(`maint-bot: using LLM ${config.model} at ${config.baseUrl}`);

  const result = await triage(input, options);
  if (result.llmError) console.error(`maint-bot: LLM failed, used heuristics instead: ${result.llmError}`);

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (flags.comment) {
    console.log(renderComment(result));
  } else {
    console.log(`Type:        ${result.type}`);
    console.log(`Labels:      ${result.labels.join(', ')}`);
    console.log(`Security:    ${result.securityConcern ? 'yes — advise private disclosure' : 'no'}`);
    console.log(`Duplicates:  ${result.duplicates.length ? result.duplicates.map((d) => `#${d.number} (${d.score}) ${d.title}`).join('; ') : 'none'}`);
    console.log(`Summary:     ${result.summary}`);
    console.log(`Response:    ${result.response.replace(/\n+/g, ' ')}`);
    console.log(`LLM:         ${result.usedLLM ? 'yes' : 'no (rules only)'}`);
  }
}

main().catch((error) => {
  console.error(`maint-bot: ${error?.message ?? error}`);
  process.exitCode = 1;
});
