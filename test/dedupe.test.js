import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cosine, findDuplicates, termVector, tokenize } from '../src/dedupe.js';

test('tokenize lowercases, strips code, urls, stopwords and punctuation', () => {
  const tokens = tokenize('The parser crashes on `--flag` when reading https://example.com/a/b');
  assert.ok(tokens.includes('parser'));
  assert.ok(tokens.includes('crashes'));
  assert.ok(!tokens.includes('the'));
  assert.ok(!tokens.some((t) => t.includes('example')));
  assert.ok(!tokens.includes('flag'));
});

test('cosine of identical vectors is 1 and disjoint is 0', () => {
  const a = termVector({ title: 'parser crashes on empty input', body: '' });
  const b = termVector({ title: 'parser crashes on empty input', body: '' });
  const c = termVector({ title: 'update readme badges', body: '' });
  assert.equal(cosine(a, b), 1);
  assert.equal(cosine(a, c), 0);
});

test('finds a duplicate with a similar title and different wording', () => {
  const current = { number: 10, title: 'Parser crashes on empty config file', body: 'Running with an empty config throws an error.' };
  const existing = [
    { number: 3, title: 'Crash when config file is empty', body: 'The parser fails when the config file is empty.', state: 'open' },
    { number: 4, title: 'Add dark mode', body: 'Would be nice to have a dark theme.', state: 'open' },
  ];
  const matches = findDuplicates(current, existing);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].number, 3);
  assert.ok(matches[0].score > 0.35);
});

test('never suggests the item itself', () => {
  const current = { number: 7, title: 'Same exact title here', body: 'Same exact body here.' };
  const matches = findDuplicates(current, [current]);
  assert.deepEqual(matches, []);
});

test('respects threshold and max options', () => {
  const current = { number: 1, title: 'Parser crashes on empty config file', body: '' };
  const existing = Array.from({ length: 6 }, (_, i) => ({
    number: 100 + i,
    title: `Parser crashes on empty config file variant ${i}`,
    body: '',
  }));
  existing.push({ number: 200, title: 'Something totally unrelated about cooking', body: '' });

  assert.equal(findDuplicates(current, existing, { max: 2 }).length, 2);
  assert.equal(findDuplicates(current, existing, { threshold: 0.9999, max: 10 }).length, 0);
});

test('handles empty and malformed input safely', () => {
  assert.deepEqual(findDuplicates({ title: '', body: '' }, [{ number: 1, title: 'x' }]), []);
  assert.deepEqual(findDuplicates({ title: 'parser crash' }, [null, {}, { title: 'parser crash' }]).length, 1);
});

test('duplicate suggestions are sorted by score descending', () => {
  const current = { number: 1, title: 'Parser crashes on empty config file', body: '' };
  const existing = [
    { number: 2, title: 'Parser crashes on empty config', body: '' },
    { number: 3, title: 'Random unrelated title', body: 'parser crashes on empty config file' },
  ];
  const matches = findDuplicates(current, existing, { threshold: 0.1 });
  assert.ok(matches.length >= 2);
  for (let i = 1; i < matches.length; i++) assert.ok(matches[i - 1].score >= matches[i].score);
});
