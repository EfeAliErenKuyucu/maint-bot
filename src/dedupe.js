/**
 * Duplicate detection with cosine similarity over token weights.
 * Title tokens count 3x, body tokens 1x, so issues with the same subject
 * match even when the descriptions are worded differently.
 */

const STOPWORDS = new Set(
  `a an and are as at be been but by can could did do does for from had has have how i if in into is it its
  may more most no not of on only or other our out please should so some such than that the their them then
  there these they this to too us was we were what when where which who why will with would you your
  issue problem bug error currently expected actual thanks thank hi hello`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    // Drop fenced code and inline code: they add noise and rarely help matching.
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/**
 * @param {{ title?: string, body?: string }} input
 * @returns {Map<string, number>}
 */
export function termVector(input) {
  const vector = new Map();
  const add = (tokens, weight) => {
    for (const token of tokens) vector.set(token, (vector.get(token) ?? 0) + weight);
  };
  add(tokenize(input.title), 3);
  add(tokenize(input.body), 1);
  return vector;
}

/**
 * @param {Map<string, number>} a
 * @param {Map<string, number>} b
 * @returns {number} cosine similarity in [0, 1]
 */
export function cosine(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const value of a.values()) normA += value * value;
  for (const value of b.values()) normB += value * value;
  for (const [token, value] of a) {
    const other = b.get(token);
    if (other) dot += value * other;
  }
  if (dot === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * @param {{ number?: number|string, title?: string, body?: string }} current
 * @param {Array<{ number?: number|string, title?: string, body?: string, state?: string }>} existing
 * @param {{ threshold?: number, max?: number }} [options]
 * @returns {Array<{ number: number|string|null, title: string, state: string, score: number }>}
 */
export function findDuplicates(current, existing = [], options = {}) {
  const threshold = options.threshold ?? 0.35;
  const max = options.max ?? 3;
  const currentVector = termVector(current);
  if (currentVector.size === 0) return [];

  const seen = new Set();
  const matches = [];
  for (const candidate of existing) {
    // Never suggest the item itself, and skip malformed entries.
    if (!candidate || typeof candidate.title !== 'string') continue;
    if (current.number != null && String(candidate.number) === String(current.number)) continue;
    const key = `${candidate.number ?? candidate.title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const score = cosine(currentVector, termVector(candidate));
    if (score >= threshold) {
      matches.push({
        number: candidate.number ?? null,
        title: candidate.title,
        state: candidate.state ?? 'open',
        score: Math.round(score * 1000) / 1000,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, max);
}
