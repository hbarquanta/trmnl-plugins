// Tests for plugins/equation-of-the-day/src/transform.js, written from docs/specs/equation-of-the-day.md only
// (sections "Plot hints", "Transform output", "Tests"). Assumed API: transform(input, now), plotLines(hint).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { transform, plotLines } = require('../src/transform.js');

// ---------- CONFIG ----------
const BOX_W = 1000;
const BOX_H = 600;
const MAX_LINES = 4;
const MAX_POINTS = 120;
const SIZE_LIMIT_BYTES = 4500;
const STORY_LIMIT = 260;
const FAILURE_MESSAGE = 'No equation today';
const CREDIT = 'Wikidata (CC0) · Wikipedia (CC BY-SA)';
const ZONE = 'Europe/Vienna';
const NOW = new Date(Date.UTC(2026, 10, 30, 11, 0));
const FUNCTIONS = [
  ['exp_decay', [0, 5]], ['gaussian', [-4, 4]], ['sine', [0, 6.2832]], ['damped_oscillator', [0, 10]],
  ['blackbody', [0.1, 3]], ['maxwell_boltzmann', [0, 5]], ['arrhenius', [200, 1000]], ['logistic', [-6, 6]],
  ['inverse_square', [1, 10]], ['michaelis_menten', [0, 10]], ['lorentz_gamma', [0, 0.99]],
  ['harmonic_well', [-3, 3]], ['particle_in_box', [0, 1]],
];
const PHASES = ['lotka_volterra', 'pendulum', 'van_der_pol'];

// ---------- helpers ----------
function dayFile(overrides = {}) {
  return {
    name: "Newton's second law",
    field: 'classical mechanics',
    year: 1687,
    who: 'Isaac Newton',
    tex: 'F = m a',
    symbols: [['F', 'net force'], ['m', 'mass'], ['a', 'acceleration']],
    hook: 'Force sets how fast motion changes.',
    story: 'First sentence here. Second sentence here. Third sentence here.',
    extract: 'First sentence here. Second sentence here. Third sentence here.',
    plot: { kind: 'function', expr: 'sine', x: [0, 6.2832] },
    ...overrides,
  };
}

function withZone(day) {
  return { ...day, trmnl: { user: { time_zone_iana: ZONE } } };
}

function run(day) {
  return transform(withZone(day), NOW);
}

function allPoints(plot) {
  return plot.lines.flat();
}

function assertPlotValid(plot, label) {
  assert.ok(plot, `${label}: plot present`);
  assert.ok(plot.lines.length >= 1, `${label}: at least one line`);
  for (const [x, y] of allPoints(plot)) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label}: finite point`);
    assert.ok(x >= 0 && x <= BOX_W, `${label}: x ${x} in 0..${BOX_W}`);
    assert.ok(y >= 0 && y <= BOX_H, `${label}: y ${y} in 0..${BOX_H}`);
  }
}

// ---------- plot hints ----------
for (const [expr, x] of FUNCTIONS) {
  test(`function ${expr}: finite points inside the box`, () => {
    assertPlotValid(plotLines({ kind: 'function', expr, x }), expr);
  });
}

for (const system of PHASES) {
  test(`phase ${system}: finite points inside the box`, () => {
    assertPlotValid(plotLines({ kind: 'phase', system }), system);
  });
}

test('map logistic_bifurcation: finite points inside the box', () => {
  assertPlotValid(plotLines({ kind: 'map', system: 'logistic_bifurcation' }), 'bifurcation');
});

test('plotLines carries short axis labels', () => {
  const p = plotLines({ kind: 'function', expr: 'gaussian', x: [-4, 4] });
  assert.equal(typeof p.xlabel, 'string');
  assert.equal(typeof p.ylabel, 'string');
  assert.ok(p.xlabel.length > 0 && p.xlabel.length <= 30);
  assert.ok(p.ylabel.length > 0 && p.ylabel.length <= 30);
});

test('plotLines of null is null', () => {
  assert.equal(plotLines(null), null);
});

test('blackbody gives several curves (3 temperatures)', () => {
  const p = plotLines({ kind: 'function', expr: 'blackbody', x: [0.1, 3] });
  assert.equal(p.lines.length, 3);
});

test('particle_in_box gives 3 curves (first 3 states)', () => {
  const p = plotLines({ kind: 'function', expr: 'particle_in_box', x: [0, 1] });
  assert.equal(p.lines.length, 3);
});

test('every plot kind stays within 4 lines and 120 points per line', () => {
  const hints = [
    ...FUNCTIONS.map(([expr, x]) => ({ kind: 'function', expr, x })),
    ...PHASES.map((system) => ({ kind: 'phase', system })),
    { kind: 'map', system: 'logistic_bifurcation' },
  ];
  for (const hint of hints) {
    const p = plotLines(hint);
    assert.ok(p.lines.length <= MAX_LINES, `${JSON.stringify(hint)} lines`);
    for (const line of p.lines) assert.ok(line.length <= MAX_POINTS, `${JSON.stringify(hint)} points`);
  }
});

test('plotLines is deterministic', () => {
  const hint = { kind: 'phase', system: 'van_der_pol' };
  assert.deepEqual(plotLines(hint), plotLines(hint));
});

// ---------- transform ----------
test('transform passes the day fields through', () => {
  const o = run(dayFile());
  assert.equal(o.ok, true);
  assert.equal(o.name, "Newton's second law");
  assert.equal(o.field, 'classical mechanics');
  assert.equal(o.year, 1687);
  assert.equal(o.who, 'Isaac Newton');
  assert.equal(o.tex, 'F = m a');
  assert.deepEqual(o.symbols, [['F', 'net force'], ['m', 'mass'], ['a', 'acceleration']]);
});

test('transform computes the plot from the hint', () => {
  const o = run(dayFile({ plot: { kind: 'function', expr: 'gaussian', x: [-4, 4] } }));
  assertPlotValid(o.plot, 'transform');
  assert.ok(o.plot.lines.length <= MAX_LINES);
});

test('transform accepts {data: jsonString} input', () => {
  const o = transform({ data: JSON.stringify(dayFile()), trmnl: { user: { time_zone_iana: ZONE } } }, NOW);
  assert.equal(o.ok, true);
  assert.equal(o.name, "Newton's second law");
});

test('null plot hint gives plot null', () => {
  const o = run(dayFile({ plot: null }));
  assert.equal(o.ok, true);
  assert.equal(o.plot, null);
});

test('story is cut to the first two sentences', () => {
  const o = run(dayFile());
  assert.equal(o.story, 'First sentence here. Second sentence here.');
});

test('story is at most 260 characters for a very long first sentences', () => {
  const long = 'word '.repeat(80).trim();
  const text = `${long}. ${long}. ${long}.`;
  const o = run(dayFile({ story: text, extract: text }));
  assert.ok(o.story.length <= STORY_LIMIT, `length ${o.story.length}`);
  assert.ok(o.story.length > 0);
});

test('output stays within 4500 bytes with a very long story and 5 symbols', () => {
  const sentence = 'This is a very long sentence about physics '.repeat(40);
  const text = `${sentence}. ${sentence}. ${sentence}.`;
  const symbols = [1, 2, 3, 4, 5].map((i) => [`s_${i}`, 'meaning '.repeat(5).trim()]);
  const o = run(dayFile({ story: text, extract: text, symbols, plot: { kind: 'function', expr: 'blackbody', x: [0.1, 3] } }));
  assert.equal(o.ok, true);
  assert.ok(Buffer.byteLength(JSON.stringify(o)) <= SIZE_LIMIT_BYTES);
});

test('output stays within 4500 bytes for the largest plot (phase, 4 lines)', () => {
  const symbols = [1, 2, 3, 4, 5].map((i) => [`s_${i}`, 'a'.repeat(40)]);
  for (const system of PHASES) {
    const o = run(dayFile({ symbols, hook: 'h'.repeat(90), plot: { kind: 'phase', system } }));
    assert.ok(Buffer.byteLength(JSON.stringify(o)) <= SIZE_LIMIT_BYTES, system);
  }
});

test('credit string is exact', () => {
  assert.equal(run(dayFile()).credit, CREDIT);
});

for (const [label, input] of [
  ['null', null],
  ['undefined', undefined],
  ['empty object', {}],
  ['empty data string', { data: '' }],
  ['invalid JSON in data', { data: '{not json' }],
]) {
  test(`bad input (${label}) gives {ok:false, message}`, () => {
    const o = transform(input, NOW);
    assert.equal(o.ok, false);
    assert.equal(o.message, FAILURE_MESSAGE);
  });
}

test('transform never throws on garbage', () => {
  const garbage = [
    42, 'text', [], [1, 2], true, () => 1, NaN,
    { data: 5 }, { data: [] }, { name: 5 }, { tex: {} },
    dayFile({ plot: 'x' }), dayFile({ plot: { kind: 'nope' } }), dayFile({ plot: { kind: 'function', expr: 'nonexistent', x: [0, 1] } }),
    dayFile({ plot: { kind: 'function', expr: 'sine', x: 'abc' } }), dayFile({ symbols: 'x' }), dayFile({ story: 123, extract: 123 }),
    withZone(dayFile({ plot: { kind: 'phase', system: 'nonexistent' } })),
  ];
  for (const g of garbage) {
    assert.doesNotThrow(() => transform(g, NOW));
    assert.doesNotThrow(() => transform(g, undefined));
  }
});

test('plotLines never throws on garbage hints', () => {
  for (const g of [undefined, 5, 'x', [], {}, { kind: 'function' }, { kind: 'function', expr: 'zzz' }, { kind: 'phase', system: 'zzz' }, { kind: 'map' }]) {
    assert.doesNotThrow(() => plotLines(g));
  }
});

// ---------- physics shape (screen space: y grows downward) ----------
const CLOSE_TOL = 0.03; // closing gap of a closed orbit, fraction of the box size
const SYM_TOL = 0.05; // symmetry tolerance, fraction of the box size

function dist(p, q) {
  return Math.hypot((p[0] - q[0]) / BOX_W, (p[1] - q[1]) / BOX_H);
}

function peakIndex(line) {
  let best = 0;
  for (let i = 1; i < line.length; i++) if (line[i][1] < line[best][1]) best = i;
  return best;
}

function meanY(line) {
  return line.reduce((s, p) => s + p[1], 0) / line.length;
}

// A libration (closed orbit) does not span the whole phase-space width; a pendulum may also show an open,
// rotating trajectory that does, so only lines spanning < 90% of the width must close.
const ROTATION_SPAN = 0.9;

for (const system of ['lotka_volterra', 'pendulum']) {
  test(`phase ${system}: every closed-orbit trajectory closes (last point near first)`, () => {
    const p = plotLines({ kind: 'phase', system });
    let checked = 0;
    for (const line of p.lines) {
      assert.ok(line.length > 10, 'trajectory has many points');
      const xs = line.map((q) => q[0]);
      if ((Math.max(...xs) - Math.min(...xs)) / BOX_W >= ROTATION_SPAN) continue;
      checked += 1;
      assert.ok(dist(line[0], line[line.length - 1]) <= CLOSE_TOL, `gap ${dist(line[0], line[line.length - 1])}`);
    }
    assert.ok(checked >= 1, 'at least one closed orbit');
  });
}

test('gaussian is symmetric: peak in the middle, equal ends', () => {
  const line = plotLines({ kind: 'function', expr: 'gaussian', x: [-4, 4] }).lines[0];
  const xs = line.map((p) => p[0]);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  assert.ok(Math.abs(line[peakIndex(line)][0] - mid) / BOX_W <= SYM_TOL, 'peak at the middle');
  const [first, last] = [line[0], line[line.length - 1]];
  assert.ok(Math.abs(first[1] - last[1]) / BOX_H <= SYM_TOL, 'ends at equal height');
  assert.ok(first[1] > line[peakIndex(line)][1], 'peak is higher on screen than the ends');
});

test('exp_decay only goes down (screen y never decreases left to right)', () => {
  const line = plotLines({ kind: 'function', expr: 'exp_decay', x: [0, 5] }).lines[0];
  for (let i = 1; i < line.length; i++) {
    assert.ok(line[i][0] >= line[i - 1][0] - 1e-6, 'x runs left to right');
    assert.ok(line[i][1] >= line[i - 1][1] - 1e-6, `y at ${i} does not rise`);
  }
  assert.ok(line[line.length - 1][1] > line[0][1] + 10, 'curve actually falls');
});

test('particle_in_box: three lines at three different, ordered levels', () => {
  // Assumes the lines are ordered by state number (1, 2, 3).
  const means = plotLines({ kind: 'function', expr: 'particle_in_box', x: [0, 1] }).lines.map(meanY);
  assert.equal(means.length, 3);
  const up = means[0] < means[1] && means[1] < means[2];
  const down = means[0] > means[1] && means[1] > means[2];
  assert.ok(up || down, `means ${means} strictly ordered`);
});

test('blackbody: the hotter curve peaks higher and further left (Wien)', () => {
  // Lines are sorted here by peak height (hotter = higher peak), so no line order is assumed.
  const lines = plotLines({ kind: 'function', expr: 'blackbody', x: [0.1, 3] }).lines;
  const peaks = lines.map((l) => ({ x: l[peakIndex(l)][0], y: l[peakIndex(l)][1] }));
  peaks.sort((a, b) => a.y - b.y); // highest on screen (smallest y) first = hottest
  assert.ok(peaks[0].x < peaks[1].x && peaks[1].x < peaks[2].x, `peak x ${peaks.map((p) => p.x)}`);
});

// ---------- day choice by local date (two day files, spec "Polling and day choice") ----------
// Written from the spec only. Input: { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }.
const NEW_YEAR_UTC = new Date(Date.UTC(2026, 11, 31, 23, 30)); // Vienna 2027-01-01 00:30, New York 2026-12-31 18:30
const VIENNA_ZONE = 'Europe/Vienna';
const NEW_YORK_ZONE = 'America/New_York';

function dated(date, name) {
  return { date, ...dayFile(), name };
}

function pick(idx0, idx1, zone, now) {
  return transform({ IDX_0: idx0, IDX_1: idx1, trmnl: { user: { time_zone_iana: zone } } }, now);
}

test('day choice: Vienna at 2026-12-31T23:30Z is 01-01 and shows IDX_1', () => {
  assert.equal(pick(dated('12-31', 'A'), dated('01-01', 'B'), VIENNA_ZONE, NEW_YEAR_UTC).name, 'B');
});

test('day choice: New York at 2026-12-31T23:30Z is 12-31 and shows IDX_0', () => {
  assert.equal(pick(dated('12-31', 'A'), dated('01-01', 'B'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'A');
});

test('day choice: a missing IDX_0 falls back to IDX_1', () => {
  assert.equal(pick(undefined, dated('01-01', 'B'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'B');
});

test('day choice: no match, closest on the leap-year circle (12-31 vs 01-01 and 01-03 -> 01-01)', () => {
  assert.equal(pick(dated('01-03', 'far'), dated('01-01', 'near'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'near');
});

test('day choice: no match, the circle has 29 February (local 03-01; IDX_0 03-04 is 3 away, IDX_1 02-27 is 3 away: tie -> IDX_0)', () => {
  const now = new Date(Date.UTC(2027, 2, 1, 12, 0)); // Vienna 2027-03-01 13:00
  assert.equal(pick(dated('03-04', 'A'), dated('02-27', 'B'), VIENNA_ZONE, now).name, 'A');
});

test('day choice: no match, a tie goes to IDX_0 (local 12-31; 12-29 and 01-02 are both 2 away)', () => {
  assert.equal(pick(dated('12-29', 'A'), dated('01-02', 'B'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'A');
});

test('day choice: an undated file loses to a dated one, even a far one', () => {
  assert.equal(pick({ ...dayFile(), name: 'U' }, dated('06-15', 'B'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'B');
});

test('day choice: an undated file alone is shown', () => {
  const o = pick({ ...dayFile(), name: 'Alone' }, undefined, NEW_YORK_ZONE, NEW_YEAR_UTC);
  assert.equal(o.ok, true);
  assert.equal(o.name, 'Alone');
});

test('day choice: a dated file alone is shown whatever its date', () => {
  assert.equal(pick(undefined, dated('06-15', 'Alone'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'Alone');
});

test('story: a single digit before the dot ends a sentence, "St. Louis" and "e.g." do not', () => {
  const digit = run(dayFile({ story: 'It freezes at 0. Ice floats. Third one.', extract: 'x' }));
  assert.equal(digit.story, 'It freezes at 0. Ice floats.');
  const abbreviation = run(dayFile({ story: 'Made in St. Louis, e.g. in bulk. Second one. Third one.', extract: 'x' }));
  assert.equal(abbreviation.story, 'Made in St. Louis, e.g. in bulk. Second one.');
});
