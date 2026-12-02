// Tests for the checks of scripts/build-numbers.mjs (version 2), written from docs/specs/number-of-the-day.md only
// (section "The list" and "Build"). The implementation was not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEntry, buildDay } from '../../../scripts/build-numbers.mjs';

// ---------- ADAPTER: names assumed, not in the spec. Change only this block. ----------
// validateEntry(entry) -> array of problems (empty = ok), or {ok, problems}, or true/false.
// buildDay(entry) -> the day object written to data/days/MM-DD.json (must still carry the entry's name).
function problemsOf(entryObj) {
  const res = validateEntry(entryObj);
  if (res === true) return [];
  if (res === false) return ['invalid'];
  if (Array.isArray(res)) return res;
  if (res && typeof res === 'object') return res.ok ? [] : (res.problems ?? res.errors ?? ['invalid']);
  return ['invalid'];
}

// ---------- fixtures ----------
function good(overrides = {}) {
  return {
    date: '12-31',
    value_tex: '1729',
    value_plain: '1729',
    name: 'Hardy-Ramanujan number',
    kind: 'integer',
    hook: 'Smallest number that is the sum of two cubes in two ways.',
    facts: [['Sum of cubes', '1^3 + 12^3 = 9^3 + 10^3'], ['Discovered', '1918']],
    story: 'Hardy visited Ramanujan in hospital in a taxi numbered 1729.',
    sources: ['https://en.wikipedia.org/wiki/1729_(number)', 'https://oeis.org/A001235'],
    plot: 'ulam',
    ...overrides,
  };
}

test('accepts a good fixture', () => {
  assert.deepEqual(problemsOf(good()), []);
});

test('rejects a hook of 91 characters', () => {
  assert.notEqual(problemsOf(good({ hook: 'x'.repeat(91) })).length, 0);
});

test('accepts a hook of exactly 90 characters', () => {
  assert.deepEqual(problemsOf(good({ hook: 'x'.repeat(90) })), []);
});

test('rejects a story of 261 characters', () => {
  assert.notEqual(problemsOf(good({ story: 'x'.repeat(261) })).length, 0);
});

test('accepts a story of exactly 260 characters', () => {
  assert.deepEqual(problemsOf(good({ story: 'x'.repeat(260) })), []);
});

test('rejects 1 fact', () => {
  assert.notEqual(problemsOf(good({ facts: [['A', '1']] })).length, 0);
});

test('rejects 4 facts', () => {
  assert.notEqual(problemsOf(good({ facts: [['A', '1'], ['B', '2'], ['C', '3'], ['D', '4']] })).length, 0);
});

test('accepts 3 facts', () => {
  assert.deepEqual(problemsOf(good({ facts: [['A', '1'], ['B', '2'], ['C', '3']] })), []);
});

test('rejects an empty sources list', () => {
  assert.notEqual(problemsOf(good({ sources: [] })).length, 0);
});

test('rejects missing sources', () => {
  const e = good();
  delete e.sources;
  assert.notEqual(problemsOf(e).length, 0);
});

test('rejects the date "13-01"', () => {
  assert.notEqual(problemsOf(good({ date: '13-01' })).length, 0);
});

test('02-29 is a valid date', () => {
  assert.deepEqual(problemsOf(good({ date: '02-29' })), []);
});

test('rejects the date "02-30"', () => {
  assert.notEqual(problemsOf(good({ date: '02-30' })).length, 0);
});

test('rejects a KaTeX parse error in value_tex', () => {
  assert.notEqual(problemsOf(good({ value_tex: '\\frac{1}{' })).length, 0);
});

test('accepts KaTeX with thin spaces and ldots', () => {
  assert.deepEqual(problemsOf(good({ value_tex: '\\pi = 3.14159\\,26535\\ldots', kind: 'math constant' })), []);
});

test('rejects an unknown kind', () => {
  assert.notEqual(problemsOf(good({ kind: 'banana' })).length, 0);
});

test('rejects an unknown plot hint', () => {
  assert.notEqual(problemsOf(good({ plot: 'pie' })).length, 0);
});

test('buildDay keeps the entry name and date', () => {
  const day = buildDay(good());
  const text = JSON.stringify(day);
  assert.ok(text.includes('Hardy-Ramanujan number'));
  assert.ok(text.includes('12-31'));
});
