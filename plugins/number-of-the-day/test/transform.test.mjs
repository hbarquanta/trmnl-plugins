// Tests for plugins/number-of-the-day/src/transform.js (version 2), written from docs/specs/number-of-the-day.md only
// (sections "Transform output", "Build" polling, "Tests"). The implementation was not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mod = require('../src/transform.js');

// ---------- ADAPTER: names and shapes assumed, not in the spec. Change only this block. ----------
// transform(input, now): input {IDX_0, IDX_1, trmnl:{user:{time_zone_iana}}}; IDX_0/IDX_1 are the day entries
//   (today's and tomorrow's UTC file, each an entry object as in data/days/MM-DD.json).
// pickDay(input, now) -> the chosen entry (or null).
// ulamCells(n) -> array of cells, or null above 10^4. A cell is a number or {n|value|number, ...}; the
//   number's own cell may be marked (it need not be prime), all other cells are primes.
// digitCounts(str) -> {digit: count} (object or length-10 array; zero counts may be present).
// factorTree(n) -> {value, children: [...]}; a leaf has no children (empty or missing).
// Wired to the real API 2026-12-02 (shapes documented in the spec): digitCounts -> {counts[10], length};
// factorTree nodes {value, base, exp, children} with prime powers as leaves (base^exp); ulamCells -> {side, rows
// (base-32, 5 cells per char, leftmost = 16), mark [x, y]} with prime cells only; pickDay(days[], localDate).
const { transform } = mod;
const digitCounts = (str) => mod.digitCounts(str).counts;
const pickDay = (input, now) => {
  const zone = input && input.trmnl && input.trmnl.user && input.trmnl.user.time_zone_iana;
  const days = [input.IDX_0, input.IDX_1].filter((d) => d && typeof d === 'object');
  return mod.pickDay(days, mod.localMonthDay(now, zone));
};
// a prime-power leaf p^k counts as k leaves p
const factorTree = (n) => {
  const expand = (node) => {
    const kids = node.children || [];
    if (kids.length === 0 && node.exp > 1) {
      return { value: node.value, children: Array.from({ length: node.exp }, () => ({ value: node.base, children: [] })) };
    }
    return { value: node.value, children: kids.map(expand) };
  };
  const tree = mod.factorTree(n);
  return tree ? expand(tree) : tree;
};
// decode the prime cells and map them back to numbers by rebuilding the spiral numbering; the orientation is found
// as the one of the 8 symmetries that puts n at `mark` (the spec fixes only "odd square spiral containing n")
const ulamCells = (n) => {
  const u = mod.ulamCells(n);
  if (!u) return null;
  const side = u.side;
  const set = [];
  u.rows.forEach((row, y) => [...row].forEach((ch, i) => {
    const v = parseInt(ch, 32);
    for (let b = 0; b < 5; b++) if (v & (16 >> b)) set.push([i * 5 + b, y]);
  }));
  const num = new Map(); // "x,y" -> number, standard spiral: 1 at centre, 2 to the right, counter-clockwise, y up
  let x = 0; let y = 0; let k = 1; num.set('0,0', 1);
  for (let len = 1; k < side * side; len += 2) {
    for (const [dx, dy, steps] of [[1, 0, 1], [0, 1, len], [-1, 0, len + 1], [0, -1, len + 1], [1, 0, len + 1]]) {
      for (let s = 0; s < steps && k < side * side; s++) { x += dx; y += dy; k += 1; num.set(x + ',' + y, k); }
    }
  }
  const c = (side - 1) / 2;
  const syms = [];
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const swap of [false, true]) syms.push([sx, sy, swap]);
  for (const [sx, sy, swap] of syms) {
    const toNum = ([px, py]) => {
      let ax = (px - c) * sx; let ay = (c - py) * sy;
      if (swap) [ax, ay] = [ay, ax];
      return num.get(ax + ',' + ay);
    };
    if (toNum(u.mark) === n) {
      const cells = set.map(toNum);
      if (!cells.includes(n)) cells.push(n); // the number's own cell (marked even when not prime)
      return cells;
    }
  }
  throw new Error('no spiral orientation puts n at mark');
};
const cellValue = (c) => (typeof c === 'number' ? c : (c.n ?? c.value ?? c.number));
const treeChildren = (t) => t.children ?? t.kids ?? [];
const treeValue = (t) => t.value ?? t.n;

// ---------- CONFIG ----------
const SIZE_LIMIT_BYTES = 4500;
const FAILURE_MESSAGE = 'No number today';
const ULAM_MAX = 10000;
const NOW_NEW_YEAR = new Date(Date.UTC(2026, 11, 31, 23, 30)); // 2026-12-31T23:30Z
const VIENNA = 'Europe/Vienna'; // UTC+1 -> 2027-01-01 00:30
const NEW_YORK = 'America/New_York'; // UTC-5 -> 2026-12-31 18:30
const NOW_MIDDAY = new Date(Date.UTC(2026, 11, 2, 11, 0));

// ---------- helpers ----------
function entry(overrides = {}) {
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

const TODAY = entry({ date: '12-31', name: 'Today entry' });
const TOMORROW = entry({ date: '01-01', name: 'Tomorrow entry', value_tex: '1', value_plain: '1', plot: 'none' });

function run(idx0, idx1, zone, now) {
  return transform({ IDX_0: idx0, IDX_1: idx1, trmnl: { user: { time_zone_iana: zone } } }, now);
}

function digitMap(counts) {
  const out = {};
  const entries = Array.isArray(counts) ? counts.map((c, d) => [d, c]) : Object.entries(counts);
  for (const [d, c] of entries) if (c) out[String(d)] = c;
  return out;
}

function leaves(tree) {
  const kids = treeChildren(tree);
  return kids.length === 0 ? [treeValue(tree)] : kids.flatMap(leaves);
}

function isPrime(n) {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d += 1) if (n % d === 0) return false;
  return true;
}

// ---------- day choice by local date ----------
test('Vienna at 2026-12-31T23:30Z is already 01-01: tomorrow file (IDX_1) is used', () => {
  assert.equal(run(TODAY, TOMORROW, VIENNA, NOW_NEW_YEAR).name, 'Tomorrow entry');
});

test('New York at 2026-12-31T23:30Z is still 12-31: today file (IDX_0) is used', () => {
  assert.equal(run(TODAY, TOMORROW, NEW_YORK, NOW_NEW_YEAR).name, 'Today entry');
});

test('midday in Vienna uses today file', () => {
  assert.equal(run(TODAY, TOMORROW, VIENNA, NOW_MIDDAY).name, 'Today entry');
});

test('pickDay returns the entry dated with the local date', () => {
  const input = { IDX_0: TODAY, IDX_1: TOMORROW, trmnl: { user: { time_zone_iana: VIENNA } } };
  assert.equal(pickDay(input, NOW_NEW_YEAR).date, '01-01');
});

test('missing matching file falls back to the other one (IDX_1 absent in New York is fine; IDX_0 absent in Vienna)', () => {
  assert.equal(run(undefined, TOMORROW, NEW_YORK, NOW_NEW_YEAR).name, 'Tomorrow entry');
});

test('missing IDX_1 when it is needed falls back to IDX_0', () => {
  const out = run(TODAY, undefined, VIENNA, NOW_NEW_YEAR);
  assert.equal(out.ok, true);
  assert.equal(out.name, 'Today entry');
});

test('garbage file for the matching day falls back to the other valid file', () => {
  const out = run(TODAY, 'not json {', VIENNA, NOW_NEW_YEAR);
  assert.equal(out.ok, true);
  assert.equal(out.name, 'Today entry');
});

test('both files garbage returns the failure message', () => {
  const out = run('garbage', 42, VIENNA, NOW_NEW_YEAR);
  assert.deepEqual({ ok: out.ok, message: out.message }, { ok: false, message: FAILURE_MESSAGE });
});

// ---------- plot helpers ----------
test('ulamCells: the number own cell is present', () => {
  const cells = ulamCells(1729);
  assert.ok(cells.some((c) => cellValue(c) === 1729));
});

test('ulamCells: every cell except the number own cell is prime', () => {
  const others = ulamCells(1729).map(cellValue).filter((v) => v !== 1729);
  assert.ok(others.length > 0);
  assert.ok(others.every(isPrime));
});

test('ulamCells: null above 10^4', () => {
  assert.equal(ulamCells(ULAM_MAX + 1), null);
});

test('ulamCells: 10^4 itself is still drawn', () => {
  assert.ok(ulamCells(ULAM_MAX));
});

test('digitCounts of "3141592653" (hand count: 3 twice, 1 twice, 5 twice, 4/9/2/6 once)', () => {
  // The brief said 3:1, but the string has two 3s (positions 1 and 10); ten digits in total.
  assert.deepEqual(digitMap(digitCounts('3141592653')), { 1: 2, 3: 2, 4: 1, 5: 2, 9: 1, 2: 1, 6: 1 });
});

test('digitCounts: counts add up to the string length', () => {
  const total = Object.values(digitMap(digitCounts('3141592653'))).reduce((a, b) => a + b, 0);
  assert.equal(total, 10);
});

test('factorTree(360): leaves multiply to 360', () => {
  assert.equal(leaves(factorTree(360)).reduce((a, b) => a * b, 1), 360);
});

test('factorTree(360): leaves are exactly the primes 2,2,2,3,3,5', () => {
  assert.deepEqual(leaves(factorTree(360)).sort((a, b) => a - b), [2, 2, 2, 3, 3, 5]);
});

test('factorTree of a prime is a single leaf', () => {
  assert.deepEqual(leaves(factorTree(97)), [97]);
});

// ---------- transform output ----------
test('good input gives ok:true', () => {
  assert.equal(run(TODAY, TOMORROW, VIENNA, NOW_MIDDAY).ok, true);
});

test('credit names the sources (Wikipedia and OEIS)', () => {
  const credit = run(TODAY, TOMORROW, VIENNA, NOW_MIDDAY).credit;
  assert.match(credit, /Wikipedia/);
  assert.match(credit, /OEIS/);
});

test('output fits in 4500 bytes with a ulam plot', () => {
  const out = run(entry({ plot: 'ulam' }), TOMORROW, VIENNA, NOW_MIDDAY);
  assert.ok(Buffer.byteLength(JSON.stringify(out)) <= SIZE_LIMIT_BYTES);
});

test('output fits in 4500 bytes at maximum text lengths with a digits plot', () => {
  const big = entry({
    plot: 'digits',
    digits: '3141592653589793238462643383279502884197169399375105820974944592307816406286',
    hook: 'h'.repeat(90),
    story: 's'.repeat(260),
    facts: [['Digits known', '1'.repeat(40)], ['First appears', '2'.repeat(40)], ['Discovered', '3'.repeat(40)]],
  });
  const out = run(big, TOMORROW, VIENNA, NOW_MIDDAY);
  assert.ok(Buffer.byteLength(JSON.stringify(out)) <= SIZE_LIMIT_BYTES);
});

test('plot none gives plot null', () => {
  assert.equal(run(entry({ plot: 'none' }), TOMORROW, VIENNA, NOW_MIDDAY).plot, null);
});

test('bad input gives {ok:false, message:"No number today"}', () => {
  const out = transform({}, NOW_MIDDAY);
  assert.deepEqual({ ok: out.ok, message: out.message }, { ok: false, message: FAILURE_MESSAGE });
});

test('transform never throws on odd inputs', () => {
  for (const bad of [undefined, null, 5, 'x', [], { IDX_0: null, IDX_1: null }, { IDX_0: { date: 3 } }, { trmnl: null }]) {
    assert.doesNotThrow(() => transform(bad, NOW_MIDDAY));
    assert.doesNotThrow(() => transform(bad, undefined));
  }
});

// ---------- neither file matches the local date: closest on a leap-year circle, tie to IDX_0 ----------
test('closeness wraps the year: local 12-31, files 01-01 and 01-03 show 01-01', () => {
  const idx0 = entry({ date: '01-01', name: 'Jan 1 entry' });
  const idx1 = entry({ date: '01-03', name: 'Jan 3 entry' });
  const now = new Date(Date.UTC(2026, 11, 31, 12, 0)); // Vienna 12-31 13:00
  assert.equal(run(idx0, idx1, VIENNA, now).name, 'Jan 1 entry');
});

test('tie in distance goes to IDX_0: local 06-15, files 06-14 and 06-16', () => {
  const idx0 = entry({ date: '06-14', name: 'Jun 14 entry' });
  const idx1 = entry({ date: '06-16', name: 'Jun 16 entry' });
  const now = new Date(Date.UTC(2026, 5, 15, 12, 0)); // Vienna 06-15
  assert.equal(run(idx0, idx1, VIENNA, now).name, 'Jun 14 entry');
});

test('west of UTC after UTC midnight: Los Angeles local 06-14, files 06-15 and 06-16 show 06-15', () => {
  const idx0 = entry({ date: '06-15', name: 'Jun 15 entry' });
  const idx1 = entry({ date: '06-16', name: 'Jun 16 entry' });
  const now = new Date(Date.UTC(2026, 5, 15, 2, 0)); // Los Angeles 06-14 19:00
  assert.equal(run(idx0, idx1, 'America/Los_Angeles', now).name, 'Jun 15 entry');
});
