import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, labelForType } from '../src/classify.js';

test('classifies a crash report as a bug', () => {
  const result = classify({ title: 'CLI crashes on empty config', body: 'It throws an exception and produces a stack trace.' });
  assert.equal(result.type, 'bug');
  assert.deepEqual(result.labels, ['type:bug']);
  assert.equal(result.securityConcern, false);
});

test('classifies a feature request', () => {
  const result = classify({ title: 'Add support for YAML config', body: 'It would be nice to configure the tool with YAML.' });
  assert.equal(result.type, 'feature');
  assert.deepEqual(result.labels, ['type:feature']);
});

test('classifies a docs issue', () => {
  const result = classify({ title: 'Typo in README', body: 'The installation guide has a typo in the first example.' });
  assert.equal(result.type, 'docs');
});

test('classifies a question', () => {
  const result = classify({ title: 'How do I reset the cache?', body: 'I tried deleting the folder but nothing happened.' });
  assert.equal(result.type, 'question');
});

test('flags security reports and does not mislabel them as plain bugs', () => {
  const result = classify({
    title: 'Path traversal in static file handler',
    body: 'An attacker can read arbitrary files. This is a security vulnerability (CVE-2026-0001 style).',
  });
  assert.equal(result.type, 'security');
  assert.equal(result.securityConcern, true);
  assert.deepEqual(result.labels, ['type:security']);
});

test('detects leaked secrets as security', () => {
  const result = classify({ title: 'Accidentally leaked API keys in logs', body: 'The debug log prints tokens.' });
  assert.equal(result.type, 'security');
});

test('falls back to other for unclassifiable text', () => {
  const result = classify({ title: 'Hello', body: '' });
  assert.equal(result.type, 'other');
  assert.deepEqual(result.labels, ['type:other']);
});

test('more matches win over earlier rules', () => {
  // One mention of "docs" vs three bug symptoms: bug should win.
  const result = classify({ title: 'Docs mention wrong flag', body: 'The command crashes, fails with an error and shows an unexpected exception.' });
  assert.equal(result.type, 'bug');
});

test('ties fall back to rule priority', () => {
  const result = classify({ title: 'Feature request', body: 'Please update the docs typo.' });
  assert.equal(result.type, 'feature');
});

test('labelForType maps unknown types to type:other', () => {
  assert.equal(labelForType('bug'), 'type:bug');
  assert.equal(labelForType('nonsense'), 'type:other');
});
