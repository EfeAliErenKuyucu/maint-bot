/**
 * Core triage pipeline shared by the GitHub Action and the CLI.
 *
 *   classify (rules) -> find duplicates -> draft summary/response (rules)
 *                    -> optional LLM refinement (falls back on error)
 */

import { classify, labelForType } from './classify.js';
import { findDuplicates } from './dedupe.js';
import { draftSummary, truncate } from './summarize.js';
import { enhanceWithLLM, resolveConfig } from './llm.js';

/**
 * @param {{
 *   number?: number|string|null,
 *   title?: string,
 *   body?: string,
 *   isPullRequest?: boolean,
 *   labels?: Array<string|{name: string}>,
 *   existingIssues?: Array<{ number?: number|string, title?: string, body?: string, state?: string }>
 * }} rawInput
 * @param {{
 *   useLLM?: boolean,
 *   apiKey?: string,
 *   baseUrl?: string,
 *   model?: string,
 *   env?: Record<string, string|undefined>,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   threshold?: number,
 *   maxDuplicates?: number
 * }} [options]
 */
export async function triage(rawInput = {}, options = {}) {
  const input = normalizeInput(rawInput);

  const heuristic = classify(input);
  const duplicates = findDuplicates(input, input.existingIssues, {
    threshold: options.threshold,
    max: options.maxDuplicates,
  });
  const draft = draftSummary(input, heuristic.type, duplicates);

  /** @type {any} */
  let result = {
    number: input.number,
    type: heuristic.type,
    label: heuristic.label,
    labels: heuristic.labels,
    securityConcern: heuristic.securityConcern,
    scores: heuristic.scores,
    duplicates,
    summary: truncate(draft.summary, 320),
    response: draft.response,
    usedLLM: false,
    llmError: null,
  };

  const wantsLLM = options.useLLM !== false;
  const config = resolveConfig(options);
  if (wantsLLM && config.apiKey) {
    result = await enhanceWithLLM(input, result, {
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      model: config.model,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
  }

  if (result.duplicates.length) {
    result.response += `\n\nPossible duplicates: ${result.duplicates
      .map((d) => (d.number != null ? `#${d.number}` : d.title))
      .join(', ')}.`;
  }
  result.label = labelForType(result.type);
  return result;
}

/**
 * @param {Record<string, any>} raw
 */
export function normalizeInput(raw = {}) {
  const toLabels = (labels) =>
    Array.isArray(labels) ? labels.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean) : [];
  return {
    number: raw.number ?? null,
    title: typeof raw.title === 'string' ? raw.title : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    isPullRequest: Boolean(raw.isPullRequest),
    labels: toLabels(raw.labels),
    existingIssues: Array.isArray(raw.existingIssues) ? raw.existingIssues : [],
  };
}
