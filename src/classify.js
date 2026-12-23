/**
 * Rule-based classification of an issue or pull request.
 * Zero dependencies and fully deterministic: the same input always gets the
 * same labels, which makes it cheap to run on every event and easy to test.
 */

const RULES = [
  {
    type: 'security',
    label: 'type:security',
    // Ordered by priority: security findings must never be silently filed as bugs.
    patterns: [
      /\b(security|vulnerabilit(?:y|ies)|cve-\d{4}-\d+|xss|csrf|ssrf|rce|exploit|path traversal|sql injection)\b/i,
      /\b(leak(?:ed|s|ing)?|expos(?:ed|ure of))\b.{0,40}\b(secrets?|tokens?|credentials?|passwords?|api keys?)\b/i,
    ],
  },
  {
    type: 'bug',
    label: 'type:bug',
    patterns: [
      /\b(bug|crash(?:es|ed|ing)?|error|exception|traceback|stack ?trace|broken|fails?|failing|failure)\b/i,
      /\b(not working|doesn'?t work|does not work|unexpected(?:ly)?|regression|wrong (?:result|output|behavior))\b/i,
    ],
  },
  {
    type: 'feature',
    label: 'type:feature',
    patterns: [
      /\b(feature request|enhancement|would be (?:nice|great|useful|helpful)|add support|support for|proposal|suggest(?:ion)?)\b/i,
      /\b(please add|could we add|it would help|nice to have)\b/i,
    ],
  },
  {
    type: 'docs',
    label: 'type:docs',
    patterns: [
      /\b(docs?|documentation|readme|typo|guide|tutorial|changelog|jsdoc|docstring)\b/i,
    ],
  },
  {
    type: 'question',
    label: 'type:question',
    patterns: [
      /^\s*(how (?:do|can|should|to)|why (?:does|is|do|doesn'?t)|what (?:is|does)|is it possible|can i)\b/im,
      /\?\s*$/m,
    ],
  },
];

/**
 * @param {string} type
 * @returns {string}
 */
export function labelForType(type) {
  const rule = RULES.find((r) => r.type === type);
  return rule ? rule.label : 'type:other';
}

export const TYPES = ['bug', 'feature', 'docs', 'question', 'security', 'other'];

/**
 * @param {{ title?: string, body?: string, isPullRequest?: boolean }} input
 * @returns {{ type: string, label: string, labels: string[], securityConcern: boolean, scores: Record<string, number> }}
 */
export function classify(input = {}) {
  const text = `${input.title ?? ''}\n${input.body ?? ''}`;
  const scores = {};

  for (const rule of RULES) {
    let matches = 0;
    for (const pattern of rule.patterns) {
      // Count matched patterns, not every occurrence: a sentence naming "docs" and "typo"
      // is still one signal, so it should not outrank a clearly stated feature request.
      if (pattern.test(text)) matches += 1;
    }
    if (matches > 0) scores[rule.type] = matches;
  }

  // Highest score wins; ties fall back to rule priority (RULES order).
  let winner = 'other';
  let best = 0;
  for (const rule of RULES) {
    const score = scores[rule.type] ?? 0;
    if (score > best) {
      best = score;
      winner = rule.type;
    }
  }

  const rule = RULES.find((r) => r.type === winner);
  return {
    type: winner,
    label: rule ? rule.label : 'type:other',
    labels: [rule ? rule.label : 'type:other'],
    securityConcern: winner === 'security',
    scores,
  };
}
