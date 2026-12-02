// Tests for plugins/number-of-the-day/src/transform.js, written from docs/specs/number-of-the-day.md only
// (sections "Which number", "Data", "Transform output", "Tests"). Known answers computed by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { transform, factorise, isPrime } = require('../src/transform.js');

// ---------- CONFIG ----------
const SIZE_LIMIT_BYTES = 4500;
const ZONE = 'Europe/Vienna';
const FIRST_LEAD = 26861; // from the spec
const LEAD_COUNT = 12345; // synthetic, only passed through
const GARBAGE = [null, undefined, {}, [], 'text', 42, true, { trmnl: null }, { trmnl: 'x' }, { IDX_0: 'x', IDX_1: 5 }];

// ---------- helpers ----------
// Noon UTC on day-of-year `n` of 2026 (not a leap year); in Europe/Vienna this is 12:00 or 13:00 on the same day.
function dayDate(n) {
  return new Date(Date.UTC(2026, 0, n, 11, 0));
}

function input(extra = {}, zone = ZONE) {
  return { trmnl: { user: { time_zone_iana: zone } }, ...extra };
}

function run(n, extra = {}) {
  return transform(input(extra), dayDate(n));
}

function raceFile() {
  const points = [];
  for (let i = 1; i <= 200; i += 1) points.push([i * 50000, 100 + i * 7]);
  return { points, first_lead: FIRST_LEAD, lead_count: LEAD_COUNT };
}

function oeisFile(n) {
  const name = 'A'.repeat(80);
  return {
    n,
    count: 4321,
    top: [
      { a: 'A000040', name },
      { a: 'A000041', name },
      { a: 'A000042', name },
    ],
  };
}

// Normalise factorise output ([[p,k],...] or {p:k}) to a sorted array of [p,k] with p > 1.
function norm(f) {
  let pairs = [];
  if (Array.isArray(f)) {
    pairs = f.map((e) => (Array.isArray(e) ? [Number(e[0]), Number(e[1])] : [Number(Object.values(e)[0]), Number(Object.values(e)[1])]));
  } else if (f && typeof f === 'object') {
    pairs = Object.entries(f).map(([p, k]) => [Number(p), Number(k)]);
  }
  return pairs.filter(([p]) => p > 1).sort((a, b) => a[0] - b[0]);
}

function sievePrime(m) {
  if (m < 2) return false;
  for (let d = 2; d * d <= m; d += 1) if (m % d === 0) return false;
  return true;
}

// Ulam spiral positions of 1..size*size, centre at ((size-1)/2, (size-1)/2); returns array index = number-1.
function ulamPositions(size) {
  const c = (size - 1) / 2;
  const pos = [[c, c]];
  let x = c;
  let y = c;
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  let d = 0;
  let run = 1;
  while (pos.length < size * size) {
    for (let rep = 0; rep < 2 && pos.length < size * size; rep += 1) {
      for (let s = 0; s < run && pos.length < size * size; s += 1) {
        x += dirs[d][0];
        y += dirs[d][1];
        pos.push([x, y]);
      }
      d = (d + 1) % 4;
    }
    run += 1;
  }
  return pos;
}

// The 8 symmetries of the square grid, as coordinate maps.
function symmetries(size) {
  const m = size - 1;
  return [
    ([x, y]) => [x, y],
    ([x, y]) => [m - x, y],
    ([x, y]) => [x, m - y],
    ([x, y]) => [m - x, m - y],
    ([x, y]) => [y, x],
    ([x, y]) => [m - y, x],
    ([x, y]) => [y, m - x],
    ([x, y]) => [m - y, m - x],
  ];
}

const key = ([x, y]) => `${x},${y}`;

// ---------- factorisation and primality ----------
test('factorise(1) has no prime factors', () => {
  assert.deepEqual(norm(factorise(1)), []);
});

test('factorise(2) is 2', () => {
  assert.deepEqual(norm(factorise(2)), [[2, 1]]);
});

test('factorise(6) is 2 * 3', () => {
  assert.deepEqual(norm(factorise(6)), [[2, 1], [3, 1]]);
});

test('factorise(28) is 2^2 * 7', () => {
  assert.deepEqual(norm(factorise(28)), [[2, 2], [7, 1]]);
});

test('factorise(97) is 97', () => {
  assert.deepEqual(norm(factorise(97)), [[97, 1]]);
});

test('factorise(227) is 227', () => {
  assert.deepEqual(norm(factorise(227)), [[227, 1]]);
});

test('factorise(256) is 2^8', () => {
  assert.deepEqual(norm(factorise(256)), [[2, 8]]);
});

test('factorise(360) is 2^3 * 3^2 * 5', () => {
  assert.deepEqual(norm(factorise(360)), [[2, 3], [3, 2], [5, 1]]);
});

test('isPrime is true for 2, 97 and 227', () => {
  assert.equal(isPrime(2), true);
  assert.equal(isPrime(97), true);
  assert.equal(isPrime(227), true);
});

test('isPrime is false for 1, 6, 28, 256 and 360', () => {
  for (const m of [1, 6, 28, 256, 360]) assert.equal(isPrime(m), false, `n=${m}`);
});

// ---------- which number ----------
test('n is the day of the year in the local zone', () => {
  assert.equal(transform(input(), new Date('2026-03-01T12:00:00Z')).n, 60); // 31 + 28 + 1
});

test('local midnight rollover: 2026-12-31T23:30Z in Europe/Vienna is day 1 of 2027', () => {
  assert.equal(transform(input(), new Date('2026-12-31T23:30:00Z')).n, 1);
});

test('the same instant in New York is still day 365', () => {
  assert.equal(transform(input({}, 'America/New_York'), new Date('2026-12-31T23:30:00Z')).n, 365);
});

test('missing zone falls back to Europe/Vienna', () => {
  assert.equal(transform({}, new Date('2026-12-31T23:30:00Z')).n, 1);
});

test('missing zone value inside trmnl.user falls back to Europe/Vienna', () => {
  assert.equal(transform({ trmnl: { user: {} } }, new Date('2026-12-31T23:30:00Z')).n, 1);
});

test('day 366 exists in a leap year', () => {
  assert.equal(transform(input(), new Date('2028-12-31T12:00:00Z')).n, 366);
});

// ---------- name, symbol, facts ----------
test('name of 227 is spelled out in English', () => {
  assert.equal(run(227).name, 'Two hundred and twenty-seven');
});

test('symbol_tex of a prime is the number itself', () => {
  assert.equal(run(227).symbol_tex, '227');
});

test('symbol_tex of 360 shows 2^3 and 3^2', () => {
  const tex = run(360).symbol_tex;
  assert.match(tex, /2\^\{3\}/);
  assert.match(tex, /3\^\{2\}/);
});

test('facts has 2 or 3 entries', () => {
  for (const n of [1, 28, 227, 360]) {
    const len = run(n).facts.length;
    assert.ok(len >= 2 && len <= 3, `n=${n} facts=${len}`);
  }
});

test('every fact has a non-empty label and value', () => {
  for (const f of run(28).facts) {
    assert.ok(String(f.label).length > 0);
    assert.ok(String(f.value).length > 0);
  }
});

test('output reports ok true for a normal day', () => {
  assert.equal(run(227).ok, true);
});

// ---------- kicker priority ----------
test('kicker of 28 is perfect (beats triangular)', () => {
  assert.match(run(28).kicker, /perfect/i);
});

test('kicker of 6 is perfect (beats triangular)', () => {
  assert.match(run(6).kicker, /perfect/i);
});

test('kicker of 24 is factorial (4!)', () => {
  assert.match(run(24).kicker, /factorial/i);
});

test('kicker of 144 is Fibonacci (beats square)', () => {
  assert.match(run(144).kicker, /fibonacci/i);
});

test('kicker of 256 is power of two (beats square)', () => {
  assert.match(run(256).kicker, /power of (two|2)/i);
});

test('kicker of 36 is square (beats triangular)', () => {
  assert.match(run(36).kicker, /square/i);
});

test('kicker of 227 is twin prime (beats prime)', () => {
  assert.match(run(227).kicker, /twin/i);
});

test('kicker of 97 is prime but not twin prime', () => {
  const k = run(97).kicker;
  assert.match(k, /prime/i);
  assert.doesNotMatch(k, /twin/i);
});

test('hook of a plain number mentions its divisor count (90 has 12)', () => {
  assert.match(run(90).hook, /12 divisors/i);
});

test('hook of 360 mentions 24 divisors', () => {
  assert.match(run(360).hook, /24 divisors/i);
});

test('kicker or hook of 28 names it perfect (the hook may show the divisor sum instead)', () => {
  assert.match(run(28).kicker + ' ' + run(28).hook, /perfect/i);
});

// ---------- spiral ----------
test('spiral size is 15 for small n', () => {
  assert.equal(run(10).spiral.size, 15);
});

test('spiral size is 17 for n=227 (15^2 < 227 <= 17^2)', () => {
  assert.equal(run(227).spiral.size, 17);
});

test('spiral size is 19 for n=300', () => {
  assert.equal(run(300).spiral.size, 19);
});

test('spiral size is capped at 21 for n=365', () => {
  assert.equal(run(365).spiral.size, 21);
});

test('spiral size is odd and within 15..21 for every day', () => {
  for (let n = 1; n <= 365; n += 1) {
    const s = run(n).spiral.size;
    assert.ok(s % 2 === 1 && s >= 15 && s <= 21, `n=${n} size=${s}`);
  }
});

test('spiral coordinates and mark lie within 0..size-1', () => {
  for (const n of [1, 28, 227, 365]) {
    const { size, cells, mark } = run(n).spiral;
    for (const [x, y] of [...cells, mark]) {
      assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < size && y < size, `n=${n}`);
    }
  }
});

test('spiral cells are distinct', () => {
  const { cells } = run(227).spiral;
  assert.equal(new Set(cells.map(key)).size, cells.length);
});

test('spiral cells are exactly the primes of an Ulam spiral of 1..size^2 and mark is the position of n', () => {
  for (const n of [28, 97, 227, 300]) {
    const { size, cells, mark } = run(n).spiral;
    const pos = ulamPositions(size);
    const cellKeys = new Set(cells.map(key));
    const ok = symmetries(size).some((sym) => {
      const primeKeys = new Set();
      for (let m = 2; m <= size * size; m += 1) if (sievePrime(m)) primeKeys.add(key(sym(pos[m - 1])));
      const same = primeKeys.size === cellKeys.size && [...primeKeys].every((k) => cellKeys.has(k));
      return same && key(sym(pos[n - 1])) === key(mark);
    });
    assert.ok(ok, `n=${n}: no Ulam orientation matches cells and mark`);
  }
});

test('mark is among the cells when n is prime', () => {
  const { cells, mark } = run(227).spiral;
  assert.ok(cells.map(key).includes(key(mark)));
});

test('mark is not among the cells when n is not prime', () => {
  const { cells, mark } = run(28).spiral;
  assert.ok(!cells.map(key).includes(key(mark)));
});

// ---------- race ----------
test('race is present on a prime day with the polled race file', () => {
  const r = run(227, { IDX_1: raceFile() }).race;
  assert.ok(r && typeof r === 'object');
});

test('race carries first_lead and lead_count from the file', () => {
  const r = run(227, { IDX_1: raceFile() }).race;
  assert.equal(r.first_lead, FIRST_LEAD);
  assert.equal(r.lead_count, LEAD_COUNT);
});

test('race points are a non-empty list of [x, y] pairs', () => {
  const { points } = run(227, { IDX_1: raceFile() }).race;
  assert.ok(Array.isArray(points) && points.length > 0);
  for (const p of points) assert.ok(Array.isArray(p) && p.length === 2);
});

test('race is null on a composite day even with the race file', () => {
  assert.equal(run(28, { IDX_1: raceFile() }).race, null);
});

test('race is null on day 1 (not prime)', () => {
  assert.equal(run(1, { IDX_1: raceFile() }).race, null);
});

test('prime day without the race file does not throw and stays ok', () => {
  assert.equal(run(227).ok, true);
});

// ---------- OEIS ----------
test('oeis is used when its n matches', () => {
  const o = run(227, { IDX_0: oeisFile(227) }).oeis;
  assert.equal(o.count, 4321);
  assert.equal(o.top[0].a, 'A000040');
});

test('oeis is null when its n differs', () => {
  assert.equal(run(227, { IDX_0: oeisFile(226) }).oeis, null);
});

test('oeis is null when the file is missing', () => {
  assert.equal(run(227).oeis, null);
});

test('with mismatching oeis the computed facts are still present', () => {
  const out = run(227, { IDX_0: oeisFile(226) });
  assert.equal(out.n, 227);
  assert.ok(out.facts.length >= 2);
});

test('credit mentions OEIS when oeis is shown', () => {
  assert.match(run(227, { IDX_0: oeisFile(227) }).credit, /OEIS/);
});

// ---------- size budget ----------
test('output stays within 4500 bytes for every day with full polled data', () => {
  for (let n = 1; n <= 365; n += 1) {
    const out = run(n, { IDX_0: oeisFile(n), IDX_1: raceFile() });
    const bytes = Buffer.byteLength(JSON.stringify(out), 'utf8');
    assert.ok(bytes <= SIZE_LIMIT_BYTES, `n=${n} bytes=${bytes}`);
  }
});

test('oversized OEIS names are trimmed so the output stays within 4500 bytes', () => {
  const huge = { n: 227, count: 9999, top: [0, 1, 2].map((i) => ({ a: `A00000${i}`, name: 'x'.repeat(3000) })) };
  const out = run(227, { IDX_0: huge, IDX_1: raceFile() });
  assert.equal(out.ok, true);
  assert.equal(out.n, 227);
  assert.ok(out.kicker);
  assert.ok(out.spiral && out.spiral.size >= 15);
  const bytes = Buffer.byteLength(JSON.stringify(out), 'utf8');
  assert.ok(bytes <= SIZE_LIMIT_BYTES, `bytes=${bytes}`);
});

// ---------- never throws ----------
test('transform never throws on garbage input', () => {
  for (const g of GARBAGE) assert.doesNotThrow(() => transform(g, dayDate(227)), `input=${JSON.stringify(g)}`);
});

test('transform never throws on garbage polled files', () => {
  for (const g of GARBAGE) {
    assert.doesNotThrow(() => transform(input({ IDX_0: g, IDX_1: g }), dayDate(227)));
  }
});

test('transform never throws on a garbage or invalid date', () => {
  for (const d of [undefined, null, new Date('nope'), 'text', 42]) {
    assert.doesNotThrow(() => transform(input(), d));
  }
});

test('transform returns an object on garbage input', () => {
  for (const g of GARBAGE) assert.equal(typeof transform(g, dayDate(227)), 'object');
});

test('factorise and isPrime do not throw on garbage', () => {
  for (const g of [null, undefined, 'x', -5, 0, 1.5, NaN]) {
    assert.doesNotThrow(() => isPrime(g));
    assert.doesNotThrow(() => factorise(g));
  }
});
