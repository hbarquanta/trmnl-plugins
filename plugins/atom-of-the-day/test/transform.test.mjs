// Tests for plugins/atom-of-the-day/src/transform.js, written from docs/specs/atom-of-the-day.md only
// (sections 2.1, 4, 7). The implementation was not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mod = require('../src/transform.js');

// ---------- ADAPTER: real API per docs/specs/atom-of-the-day.md section 7.1. Change only this block. ----------
// transform(input, now); day files as in data/days/*.json: trend {key, label, unit, min, max, points: [[x, y]], mark: [x, y] | null, value}, orbital {n, l, label, zeff, size,
// extent_pm, rows}. Output panel {type: 'trend' | 'orbital', points, mark, ...} (spec 7.1). cutStory(text, limit) is exported by the build script.
const { transform } = mod;
const build = await import('../../../scripts/build-atoms.mjs');
const cutStory = (text, max = 260) => build.cutStory(text, max);
const panelKind = (out) => out.panel && out.panel.type;

// ---------- CONFIG ----------
const SIZE_LIMIT_BYTES = 4500;
const VIENNA = 'Europe/Vienna';
const NEW_YORK = 'America/New_York';
const STORY_MAX = 260;
const STORY_MAX_WITH_ANNIVERSARY = 180;

// ---------- fixtures ----------
function orbital(size = 39) {
  return { n: 3, l: 2, label: '3d', zeff: 6.25, size, extent_pm: 200, rows: Array.from({ length: size }, (_, i) => ((i * 7) % 16).toString(16).repeat(size)) };
}
// 118 points, x = (Z - 1) / 117 * 1000, y a sawtooth in 0..1000 (integers), as in spec 7.1
function trend(n = 118, overrides = {}) {
  const points = Array.from({ length: n }, (_, i) => [Math.round((i / Math.max(n - 1, 1)) * 1000), (i * 97) % 1001]);
  return {
    key: 'ie_ev', label: 'First ionisation energy', unit: 'eV', min: 3.9, max: 24.6, points, mark: points[Math.min(25, n - 1)],
    value: '7.9', ...overrides,
  };
}
function day(mmdd, z, symbol, overrides = {}) {
  return {
    mmdd, z, symbol, name: `Name${symbol}`, mass: '55.845', block: 'd', period: 4, group: 8,
    config: '[Ar] 3d6 4s2', predicted: false, shells: [2, 8, 14, 2], state: 'Solid', melt_k: 1811, boil_k: 3134,
    density: 7.874, en_pauling: 1.83, ie_ev: 7.9, year_discovered: 'Ancient', discoverer: null,
    hook: 'A short hook.', story: 'First sentence here. Second sentence here. Third sentence here.',
    anniversary: null, trend: trend(), orbital: orbital(),
    source: { pubchem: 'p', wikidata: 'w', wiki: 'k' },
    ...overrides,
  };
}
const ANNIVERSARY = { year: 1774, kind: 'isolated', text: 'Joseph Priestley freed a new gas', who: 'Priestley', source: 'https://example.org' };
const run = (idx0, idx1, zone, now) => transform({ IDX_0: idx0, IDX_1: idx1, trmnl: { user: { time_zone_iana: zone } } }, now);

// ---------- local date pick ----------
const DEC31 = day('12-31', 11, 'Na');
const JAN01 = day('01-01', 19, 'K');
const NOW_NEW_YEAR_UTC = new Date('2026-12-31T23:30:00Z');

test('Vienna at 2026-12-31T23:30Z is 01-01: the 01-01 file (IDX_1) is shown', () => {
  assert.equal(run(DEC31, JAN01, VIENNA, NOW_NEW_YEAR_UTC).symbol, 'K');
});
test('New York at 2026-12-31T23:30Z is 12-31: the 12-31 file (IDX_0) is shown', () => {
  assert.equal(run(DEC31, JAN01, NEW_YORK, NOW_NEW_YEAR_UTC).symbol, 'Na');
});
test('missing matching file falls back to the other one', () => {
  const out = run(DEC31, null, VIENNA, NOW_NEW_YEAR_UTC);
  assert.equal(out.ok, true);
  assert.equal(out.symbol, 'Na');
});

// ---------- anniversary line ----------
test('anniversary line shows when the shown file date equals the local date, with year and years ago', () => {
  const file = day('08-01', 8, 'O', { anniversary: ANNIVERSARY });
  const out = run(file, null, VIENNA, new Date('2026-08-01T10:00:00Z'));
  assert.equal(typeof out.anniversary_line, 'string');
  assert.ok(out.anniversary_line.includes('1774'));
  assert.ok(out.anniversary_line.includes('252 years ago'));
});
test('anniversary line is null when the shown file is not the local date (closest file used)', () => {
  const idx0 = day('06-14', 8, 'O', { anniversary: ANNIVERSARY });
  const idx1 = day('06-16', 9, 'F');
  const out = run(idx0, idx1, VIENNA, new Date('2026-06-15T12:00:00Z')); // Vienna 06-15, no file matches
  assert.equal(out.symbol, 'O');
  assert.equal(out.anniversary_line, null);
});
test('anniversary line is null when the matching file has no anniversary', () => {
  const out = run(day('08-01', 8, 'O'), null, VIENNA, new Date('2026-08-01T10:00:00Z'));
  assert.equal(out.anniversary_line, null);
});

// ---------- hour-alternating panel ----------
const NOON_UTC = (h) => new Date(Date.UTC(2026, 7, 1, h, 30)); // Vienna is UTC+2 in August
test('even local hour (12:30 Vienna) shows the trend', () => {
  assert.equal(panelKind(run(day('08-01', 26, 'Fe'), null, VIENNA, NOON_UTC(10))), 'trend');
});
test('odd local hour (13:30 Vienna) shows the orbital', () => {
  assert.equal(panelKind(run(day('08-01', 26, 'Fe'), null, VIENNA, NOON_UTC(11))), 'orbital');
});
test('even hour with no trend falls back to the orbital', () => {
  assert.equal(panelKind(run(day('08-01', 26, 'Fe', { trend: null }), null, VIENNA, NOON_UTC(10))), 'orbital');
});
test('odd hour with no orbital falls back to the trend', () => {
  assert.equal(panelKind(run(day('08-01', 26, 'Fe', { orbital: null }), null, VIENNA, NOON_UTC(11))), 'trend');
});

// ---------- trend panel ----------
test('trend panel carries the mark and value of the day element', () => {
  const out = run(day('08-01', 26, 'Fe'), null, VIENNA, NOON_UTC(10));
  assert.deepEqual(out.panel.mark, trend().mark);
  assert.ok(String(out.panel.value).startsWith('7.9'), out.panel.value); // formatted with its unit in the output
});
test('an element without a value (mark null): the trend panel still shows, without a mark', () => {
  const file = day('08-01', 118, 'Og', { trend: trend(118, { mark: null, value: null }) });
  const out = run(file, null, VIENNA, NOON_UTC(10));
  assert.equal(panelKind(out), 'trend');
  assert.equal(out.panel.mark, null);
});
test('invalid trend points are dropped, valid ones kept', () => {
  const valid = [[0, 0], [500, 400], [1000, 1000]];
  const bad = [[NaN, 5], [null, 3], 'x', [4], [10, 'y'], null];
  const file = day('08-01', 26, 'Fe', { trend: trend(3, { points: [valid[0], bad[0], valid[1], bad[1], bad[2], bad[3], bad[4], bad[5], valid[2]] }) });
  const out = run(file, null, VIENNA, NOON_UTC(10));
  assert.deepEqual(out.panel.points, valid);
});
test('credit never contains NIST, at either hour', () => {
  for (const h of [10, 11]) assert.ok(!/NIST/i.test(run(day('08-01', 26, 'Fe'), null, VIENNA, NOON_UTC(h)).credit));
});

// ---------- facts, story, size ----------
test('output has 2 or 3 facts', () => {
  const out = run(day('08-01', 26, 'Fe'), null, VIENNA, NOON_UTC(10));
  assert.ok(out.facts.length >= 2 && out.facts.length <= 3);
});
const SENT = (c, n) => `${c.repeat(n)}.`;
test('story is at most 260 characters without an anniversary', () => {
  const story = `${SENT('a', 150)} ${SENT('b', 150)} ${SENT('c', 50)}`;
  const out = run(day('08-01', 26, 'Fe', { story }), null, VIENNA, NOON_UTC(10));
  assert.ok(out.story.length <= STORY_MAX);
});
test('story is at most 180 characters when an anniversary is shown', () => {
  const story = `${SENT('a', 100)} ${SENT('b', 100)} ${SENT('c', 50)}`;
  const out = run(day('08-01', 26, 'Fe', { story, anniversary: ANNIVERSARY }), null, VIENNA, NOON_UTC(10));
  assert.ok(out.story.length <= STORY_MAX_WITH_ANNIVERSARY);
});
test('output fits in 4500 bytes at maximum payload (118 trend points, 39x39 orbital, 7 rings)', () => {
  const big = day('08-01', 118, 'Og', {
    shells: [2, 8, 18, 32, 32, 18, 8], trend: trend(118), orbital: orbital(39), hook: 'h'.repeat(90),
    story: `${SENT('s', 120)} ${SENT('t', 120)}`, anniversary: ANNIVERSARY,
  });
  for (const h of [10, 11]) {
    const out = run(big, null, VIENNA, NOON_UTC(h));
    assert.ok(Buffer.byteLength(JSON.stringify(out)) <= SIZE_LIMIT_BYTES);
  }
});

// ---------- bad input ----------
test('bad input gives ok:false and a non-empty message', () => {
  const out = run(null, null, VIENNA, NOON_UTC(10));
  assert.equal(out.ok, false);
  assert.equal(typeof out.message, 'string');
  assert.ok(out.message.length > 0);
});
test('transform never throws on odd inputs', () => {
  for (const bad of [undefined, null, 5, 'x', [], { IDX_0: null, IDX_1: null }, { IDX_0: { mmdd: 3 } }, { trmnl: null }]) {
    assert.doesNotThrow(() => transform(bad, NOON_UTC(10)));
  }
});

// ---------- cutStory ----------
test('cutStory keeps exactly the first two sentences', () => {
  assert.equal(cutStory('One is here. Two is here. Three is here.'), 'One is here. Two is here.');
});
test('cutStory result is at most 260 characters for long sentences', () => {
  assert.ok(cutStory(`${SENT('a', 200)} ${SENT('b', 200)} ${SENT('c', 10)}`).length <= STORY_MAX);
});
