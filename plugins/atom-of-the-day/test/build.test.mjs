// Tests for the build-side logic of scripts/build-atoms.mjs, written from docs/specs/atom-of-the-day.md only
// (sections 2.3, 2.4, 3, 7). The implementation was not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as build from '../../../scripts/build-atoms.mjs';

// ---------- ADAPTER: real API per docs/specs/atom-of-the-day.md section 7.1. Change only this block. ----------
// shellsFromConfig(text) -> number[]; slaterZeff(config, z, n, l) -> number; orbitalGrid(n, l, zeff, size = 40) -> {size, rows}
// (m = 0 implied; rows = base-16 strings, row index = z, column = x); assignDays(events, elements) -> {days:[{mmdd, z, event}]}
// (event is null on pool days); weekdayWarnings(events) -> warnings, rows carry venue; cutStory(text, limit) is a build export.
const shellsFromConfig = (cfg) => build.shellsFromConfig(cfg);
const slaterZeff = (cfg, z, n, l) => build.slaterZeff(cfg, z, n, l);
const orbitalGrid = (n, l, zeff) => build.orbitalGrid(n, l, zeff).rows.map((r) => [...r].map((ch) => parseInt(ch, 16)));
const calendarOf = (events, elements) =>
  build.assignDays(events, elements).days.map((e) => ({ mmdd: e.mmdd, z: e.z, anniversary: Boolean(e.event) }));
const checkWeekdays = (events) => build.weekdayWarnings(events);

// ---------- CONFIG ----------
const GRID_MAX = 40;
const MIN_GAP_DAYS = 60;
const ELEMENT_COUNT = 118;
const DAYS_IN_LEAP_YEAR = 366;
const ELEMENTS = Array.from({ length: ELEMENT_COUNT }, (_, i) => ({ z: i + 1, block: ['s', 'p', 'd', 'f'][i % 4] }));

// ---------- shells ----------
test('Fe [Ar] 3d6 4s2 gives 2,8,14,2', () => assert.deepEqual(shellsFromConfig('[Ar] 3d6 4s2'), [2, 8, 14, 2]));
test('Cu (exception 3d10 4s1) gives 2,8,18,1', () => assert.deepEqual(shellsFromConfig('[Ar] 3d10 4s1'), [2, 8, 18, 1]));
test('Cr 3d5 4s1 gives 2,8,13,1', () => assert.deepEqual(shellsFromConfig('[Ar] 3d5 4s1'), [2, 8, 13, 1]));
test('Og gives 2,8,18,32,32,18,8', () => {
  assert.deepEqual(shellsFromConfig('[Rn] 5f14 6d10 7s2 7p6'), [2, 8, 18, 32, 32, 18, 8]);
});

// ---------- Slater's rules ----------
// Rule: Z_eff = Z - S. Groups (1s)(2s2p)(3s3p)(3d)(4s4p)... For an s/p electron: 0.35 per other electron in the same
// group (0.30 for 1s), 0.85 per electron one shell lower, 1.00 per electron two or more shells lower. For a d electron:
// 0.35 per other d electron, 1.00 per electron in every lower group.
const TOL = 0.01;
test('Slater Z_eff(1s of He) = 1.70', () => assert.ok(Math.abs(slaterZeff('1s2', 2, 1, 0) - 1.7) < TOL));
test('Slater Z_eff(2p of C) = 3.25', () => assert.ok(Math.abs(slaterZeff('[He] 2s2 2p2', 6, 2, 1) - 3.25) < TOL));
test('Slater Z_eff(3d of Fe) = 6.25', () => assert.ok(Math.abs(slaterZeff('[Ar] 3d6 4s2', 26, 3, 2) - 6.25) < TOL));
test('Slater Z_eff(4s of Fe) = 3.75', () => assert.ok(Math.abs(slaterZeff('[Ar] 3d6 4s2', 26, 4, 0) - 3.75) < TOL));

// ---------- orbital grid ----------
// Spec 7.1 (amended 2026-12-02): the grid has an odd number of cells, so its middle row lies on z = 0, the nodal
// plane of a p orbital with m = 0, where the density is exactly zero.
test('2p m=0: the middle row (nodal plane z=0) is all level 0', () => {
  const grid = orbitalGrid(2, 1, 3.25);
  assert.equal(grid.length % 2, 1, 'odd size');
  assert.ok(grid[(grid.length - 1) / 2].every((v) => v === 0), grid[(grid.length - 1) / 2].join(''));
});
test('2p m=0 has density somewhere off the plane (not an empty grid)', () => {
  assert.ok(Math.max(...orbitalGrid(2, 1, 3.25).flat()) > 0);
});
test('1s is symmetric under x -> -x', () => {
  for (const row of orbitalGrid(1, 0, 1.0)) assert.deepEqual(row, [...row].reverse());
});
test('1s is symmetric under z -> -z', () => {
  const grid = orbitalGrid(1, 0, 1.0);
  assert.deepEqual(grid, [...grid].reverse());
});
test('grid values lie in 0..15 (3d, m=0)', () => {
  for (const v of orbitalGrid(3, 2, 6.25).flat()) assert.ok(Number.isInteger(v) && v >= 0 && v <= 15);
});
test('grid is at most 40 x 40', () => {
  const grid = orbitalGrid(4, 3, 5);
  assert.ok(grid.length <= GRID_MAX);
  assert.ok(grid.every((r) => r.length <= GRID_MAX));
});

// ---------- assignDays ----------
const ev = (z, date, kind = 'discovered', confidence = 'high') => ({
  z, date, kind, confidence, who: 'x', text: 'x', source: 'https://example.org', quote: 'x',
});
const FIXTURE_EVENTS = [
  ev(95, '1945-11-11', 'announced'), ev(96, '1945-11-11', 'announced'), // same date, one candidate each: lower Z wins
  ev(10, '1898-03-03'), ev(10, '1898-05-05'), ev(20, '1807-03-03'),     // 10 has two candidates, 20 has one
  ev(113, '2015-12-30', 'recognised'), ev(113, '2016-11-28', 'named'),
  ev(115, '2004-02-02'), ev(115, '2015-12-30', 'recognised'), ev(115, '2016-11-28', 'named'),
  ev(117, '2010-04-09'), ev(117, '2015-12-30', 'recognised'), ev(117, '2016-11-28', 'named'),
  ev(118, '2002-10-09'), ev(118, '2015-12-30', 'recognised'), ev(118, '2016-11-28', 'named'),
  ev(6, '1900-01-01', 'culture'), ev(6, '1774-05-06'),                  // scientific ranks before culture
  ev(30, '1746-08-08', 'discovered', 'low'),                            // low confidence: ignored
];
const cal = calendarOf(FIXTURE_EVENTS, ELEMENTS);
const byDay = new Map(cal.map((e) => [e.mmdd, e]));

test('calendar has 366 days', () => assert.equal(cal.length, DAYS_IN_LEAP_YEAR));
test('02-29 is a date', () => assert.ok(byDay.has('02-29')));
test('every date appears once and has exactly one element', () => {
  assert.equal(byDay.size, DAYS_IN_LEAP_YEAR);
  assert.ok(cal.every((e) => Number.isInteger(e.z) && e.z >= 1 && e.z <= ELEMENT_COUNT));
});
test('each element has at most one anniversary', () => {
  const count = new Map();
  for (const e of cal) if (e.anniversary) count.set(e.z, (count.get(e.z) || 0) + 1);
  assert.ok([...count.values()].every((c) => c === 1));
});
test('two elements on one date, one candidate each: lower Z (Am 95) gets 11-11', () => {
  assert.deepEqual({ z: byDay.get('11-11').z, a: byDay.get('11-11').anniversary }, { z: 95, a: true });
});
test('the loser (Cm 96) appears in the pool, not as an anniversary', () => {
  assert.ok(cal.some((e) => e.z === 96 && !e.anniversary));
  assert.ok(!cal.some((e) => e.z === 96 && e.anniversary));
});
test('fewest candidates first: element 20 (one candidate) gets 03-03, element 10 takes 05-05', () => {
  assert.equal(byDay.get('03-03').z, 20);
  assert.deepEqual({ z: byDay.get('05-05').z, a: byDay.get('05-05').anniversary }, { z: 10, a: true });
});
test('Nh takes 12-30', () => assert.deepEqual({ z: byDay.get('12-30').z, a: byDay.get('12-30').anniversary }, { z: 113, a: true }));
test('Mc, Ts, Og take their earlier dates 02-02, 04-09, 10-09', () => {
  for (const [d, z] of [['02-02', 115], ['04-09', 117], ['10-09', 118]]) {
    assert.deepEqual({ z: byDay.get(d).z, a: byDay.get(d).anniversary }, { z, a: true });
  }
});
test('28 Nov stays free: no anniversary there', () => assert.equal(byDay.get('11-28').anniversary, false));
test('scientific event ranks before culture: carbon takes 05-06, not 01-01', () => {
  assert.deepEqual({ z: byDay.get('05-06').z, a: byDay.get('05-06').anniversary }, { z: 6, a: true });
  assert.equal(byDay.get('01-01').anniversary, false);
});
test('a low-confidence event is ignored', () => assert.equal(byDay.get('08-08').anniversary, false));
test('same inputs give the same calendar (determinism)', () => {
  assert.deepEqual(calendarOf(FIXTURE_EVENTS, ELEMENTS), cal);
});
test('every element appears 3 or 4 times', () => {
  const count = new Map();
  for (const e of cal) count.set(e.z, (count.get(e.z) || 0) + 1);
  for (let z = 1; z <= ELEMENT_COUNT; z++) assert.ok([3, 4].includes(count.get(z)), `z=${z} appears ${count.get(z)}`);
});
test('repeated elements are at least 60 days apart, cyclic over the year', () => {
  const days = new Map();
  cal.forEach((e, i) => days.set(e.z, [...(days.get(e.z) || []), i]));
  for (const [z, idx] of days) {
    for (let a = 0; a < idx.length; a++) {
      for (let b = a + 1; b < idx.length; b++) {
        const d = idx[b] - idx[a];
        assert.ok(Math.min(d, DAYS_IN_LEAP_YEAR - d) >= MIN_GAP_DAYS, `z=${z} days ${idx[a]} and ${idx[b]}`);
      }
    }
  }
});

// ---------- trend property (read from the generated day files: data/days/MM-DD.json) ----------
// Spec section 7: Z mod 3 -> 0 ionisation energy (ie_ev), 1 electronegativity (en_pauling), 2 atomic radius (radius_pm);
// no value -> the next one in that order. Key names are those of the data files. trendProperty is not named in the spec.
const DAYS_DIR = new URL('../data/days/', import.meta.url);
const dayByZ = new Map(readdirSync(DAYS_DIR).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(new URL(f, DAYS_DIR), 'utf8'))).map((d) => [d.z, d]));
test('trend property is ionisation energy for Co (Z=27, 27 mod 3 = 0)', () => assert.equal(dayByZ.get(27).trend.key, 'ie_ev'));
test('trend property is electronegativity for Ni (Z=28, 28 mod 3 = 1)', () => assert.equal(dayByZ.get(28).trend.key, 'en_pauling'));
test('trend property is atomic radius for Fe (Z=26, 26 mod 3 = 2)', () => assert.equal(dayByZ.get(26).trend.key, 'radius_pm'));
test('Md (Z=101, mod 3 = 2) has no radius: falls to the next property, ionisation energy, with a mark', () => {
  assert.equal(dayByZ.get(101).trend.key, 'ie_ev');
  assert.notEqual(dayByZ.get(101).trend.mark, null);
});
test('Og (Z=118) has no value for any property: its trend has mark null', () => assert.equal(dayByZ.get(118).trend.mark, null));

// ---------- weekday check ----------
// Academie des sciences sessions are Mondays; Royal Society readings are Thursdays (spec section 7).
const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
function nextWeekday(startIso, dow) {
  const d = new Date(`${startIso}T12:00:00Z`);
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const inst = (name, date) => ({ ...ev(1, date), who: 'x', venue: name });

test('an Academie des sciences row on a Tuesday yields a warning naming the row', () => {
  const date = nextWeekday('1800-01-01', 2);
  assert.equal(weekday(date), 2);
  const warnings = checkWeekdays([inst('Academie des sciences', date)]);
  assert.equal(warnings.length, 1);
  assert.ok(String(warnings[0]).includes(date));
});
test('an Academie des sciences row on a Monday yields no warning', () => {
  assert.deepEqual(checkWeekdays([inst('Academie des sciences', nextWeekday('1800-01-01', 1))]), []);
});
test('a Royal Society row on a Thursday yields no warning', () => {
  const date = nextWeekday('1800-01-01', 4);
  assert.equal(weekday(date), 4);
  assert.deepEqual(checkWeekdays([inst('Royal Society', date)]), []);
});
