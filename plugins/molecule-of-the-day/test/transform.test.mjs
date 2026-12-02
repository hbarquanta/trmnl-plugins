// Tests for plugins/molecule-of-the-day/src/transform.js, written from docs/specs/molecule-of-the-day.md only
// (sections "Day file shape", "Transform", "Tests"). Synthetic day files, coordinates in Angstrom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mod from '../src/transform.js';

const { run, transform } = mod;

// ---------- CONFIG ----------
const BOX = 1000; // projected coordinates are integers 0..BOX
const SIZE_LIMIT_BYTES = 4500;
const STORY_LIMIT = 260; // characters
const H_DROP_ABOVE = 40; // atoms
const FAILURE_MESSAGE = 'No molecule today';
const ZONE = 'Europe/Vienna';

// ---------- helpers ----------
// A date whose hour in Europe/Vienna (CET, late November) is `hour`; `dayOffset` shifts whole days.
function viennaHour(hour, dayOffset = 0) {
  return new Date(Date.UTC(2026, 10, 29 + dayOffset, hour - 1, 30));
}

function dayFile(overrides = {}) {
  return {
    cid: 1,
    name: 'Testmolekül',
    category: 'curiosity',
    hook: 'Ein Test.',
    formula: 'H2O',
    weight: 18.015,
    iupac: 'oxidane',
    story: 'First sentence. Second sentence. Third sentence.',
    atoms: [],
    bonds: [],
    dims: 3,
    source: { pubchem: 'https://pubchem.ncbi.nlm.nih.gov/compound/1', wiki: 'https://en.wikipedia.org/wiki/Test' },
    ...overrides,
  };
}

function withZone(day) {
  return { ...day, trmnl: { user: { time_zone_iana: ZONE } } };
}

function out(day, hour = 12, dayOffset = 0) {
  return transform(withZone(day), viennaHour(hour, dayOffset));
}

function water() {
  return dayFile({
    atoms: [['O', 0, 0, 0], ['H', 0.757, 0.586, 0.2], ['H', -0.757, 0.586, -0.2]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  });
}

function methane() {
  const a = 0.629; // C-H 1.09 A along the cube diagonals
  return dayFile({
    formula: 'CH4',
    atoms: [['C', 0, 0, 0], ['H', a, a, a], ['H', a, -a, -a], ['H', -a, a, -a], ['H', -a, -a, a]],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]],
  });
}

// Planar ring of six carbons, z = 0, dims 2.
function flatRing() {
  const atoms = [];
  const bonds = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i;
    atoms.push(['C', 1.4 * Math.cos(angle), 1.4 * Math.sin(angle), 0]);
    bonds.push([i, (i + 1) % 6, 1]);
  }
  return dayFile({ formula: 'C6', dims: 2, atoms, bonds });
}

// Zigzag carbon chain with a varying z so depth is not trivial; no hydrogens.
function carbonChain(n) {
  const atoms = [];
  const bonds = [];
  for (let i = 0; i < n; i += 1) {
    atoms.push(['C', 1.25 * i, (i % 2) * 0.8, (i % 3) * 0.9]);
    if (i > 0) bonds.push([i - 1, i, 1]);
  }
  return dayFile({ formula: `C${n}`, atoms, bonds });
}

// Carbon chain of `nCarbon` atoms with `nHydrogen` hydrogens attached round-robin.
function alkaneLike(nCarbon, nHydrogen) {
  const day = carbonChain(nCarbon);
  for (let k = 0; k < nHydrogen; k += 1) {
    const host = k % nCarbon;
    const [, x, y, z] = day.atoms[host];
    const side = k % 2 === 0 ? 1 : -1;
    day.atoms.push(['H', x + 0.2 * side, y + 1.0 * side, z + 0.9 * side]);
    day.bonds.push([host, day.atoms.length - 1, 1]);
  }
  day.formula = `C${nCarbon}H${nHydrogen}`;
  return day;
}

// Glycine-like heteroatom set: N, O, O plus C and H.
function glycine() {
  return dayFile({
    formula: 'C2H5NO2',
    atoms: [
      ['N', -1.2, 0.3, 0.1], ['C', 0, -0.4, 0], ['C', 1.2, 0.4, 0.2], ['O', 2.3, -0.1, 0.4], ['O', 1.1, 1.7, -0.3],
      ['H', -1.9, -0.3, 0.3], ['H', 0, -1.0, 0.9], ['H', 0, -1.0, -0.9],
    ],
    bonds: [[0, 1, 1], [1, 2, 1], [2, 3, 2], [2, 4, 1], [0, 5, 1], [1, 6, 1], [1, 7, 1]],
  });
}

// Halogen, S, P and a metal, all heteroatoms by the spec.
function heteroZoo() {
  return dayFile({
    formula: 'CHClFeNPS',
    atoms: [['C', 0, 0, 0], ['Cl', 1.8, 0, 0.3], ['S', -1.8, 0.2, 0], ['P', 0, 1.8, -0.4], ['Fe', 0, -2.0, 0.5], ['H', 0.5, 0.5, 0.9]],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1], [0, 5, 1]],
  });
}

function bytes(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function sentence(len, end = '.') {
  // one sentence of exactly `len` characters ending in `end`
  const body = 'Wort '.repeat(Math.ceil(len / 5)).slice(0, len - 1).trimEnd();
  return `${body.padEnd(len - 1, 'x')}${end}`;
}

function allCoordinates(output) {
  const values = [];
  output.atoms.forEach((a) => values.push(a[0], a[1]));
  output.bonds.forEach((b) => values.push(b[0], b[1], b[2], b[3]));
  return values;
}

// ---------- projection ----------
test('all projected atom centres are integers within 0..1000', () => {
  for (const day of [water(), methane(), glycine(), carbonChain(12)]) {
    for (const hour of [0, 5, 13, 23]) {
      const result = out(day, hour);
      assert.equal(result.ok, true);
      for (const atom of result.atoms) {
        for (const value of [atom[0], atom[1]]) {
          assert.ok(Number.isInteger(value) && value >= 0 && value <= BOX, `centre ${value}`);
        }
      }
    }
  }
});

test('all projected bond end points are within 0..1000', () => {
  const result = out(carbonChain(12), 9);
  assert.ok(result.bonds.length > 0);
  for (const bond of result.bonds) {
    for (const value of bond.slice(0, 4)) {
      assert.ok(value >= 0 && value <= BOX, `bond coordinate ${value}`);
    }
  }
});

test('the molecule fills the box: the largest extent reaches close to 1000', () => {
  const result = out(carbonChain(12), 0);
  const xs = result.atoms.map((a) => a[0]);
  const ys = result.atoms.map((a) => a[1]);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  assert.ok(extent > 0.5 * BOX, `extent ${extent}`);
});

test('atom entries are [cx, cy, r, shade, label] with r > 0', () => {
  const result = out(methane());
  for (const atom of result.atoms) {
    assert.equal(atom.length, 5);
    assert.ok(atom[2] > 0);
  }
});

test('bond entries are [x1, y1, x2, y2, w] with numeric width', () => {
  const result = out(methane());
  assert.ok(result.bonds.length > 0);
  for (const bond of result.bonds) {
    assert.equal(bond.length, 5);
    assert.ok(bond.every((v) => typeof v === 'number' && Number.isFinite(v)));
  }
});

test('atom radius follows CPK-like order: H < C < S', () => {
  const day = dayFile({
    formula: 'CH4S',
    atoms: [['C', 0, 0, 0], ['S', 1.8, 0, 0], ['H', -0.6, 0.9, 0], ['H', -0.6, -0.5, 0.8], ['H', -0.6, -0.5, -0.8], ['H', 2.2, 1.2, 0]],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1], [1, 5, 1]],
  });
  const result = out(day);
  const labelled = result.atoms.find((a) => a[4] === 'S');
  const unlabelled = result.atoms.filter((a) => !a[4]);
  const radii = [...new Set(unlabelled.map((a) => a[2]))].sort((p, q) => p - q);
  assert.equal(radii.length, 2, 'H and C have two distinct radii');
  assert.ok(radii[0] < radii[1]);
  assert.ok(radii[1] < labelled[2], 'S larger than C');
});

// ---------- painter order and shade ----------
test('painter order: shade (depth) never decreases towards the viewer, i.e. back first', () => {
  const result = out(carbonChain(10), 3);
  const shades = result.atoms.map((a) => a[3]);
  for (let i = 1; i < shades.length; i += 1) {
    assert.ok(shades[i] <= shades[i - 1], `shade ${shades[i - 1]} then ${shades[i]}`);
  }
});

test('shade of heavy atoms is an integer in 0..9 and spans back 9 to front 0 (spec rule 3)', () => {
  const result = out(carbonChain(10), 3);
  const shades = result.atoms.map((a) => a[3]);
  assert.ok(shades.every((s) => Number.isInteger(s) && s >= 0 && s <= 9));
  assert.equal(shades[0], 9, 'backmost atom');
  assert.equal(shades[shades.length - 1], 0, 'frontmost atom');
});

// ---------- rotation ----------
test('different hours give different projected coordinates for a 3D molecule', () => {
  const day = carbonChain(8);
  const at0 = out(day, 0);
  const at6 = out(day, 6);
  assert.notDeepEqual(at0.atoms, at6.atoms);
});

test('rotation is periodic over 24 h: same hour on the next day gives identical coordinates', () => {
  const day = glycine();
  for (const hour of [0, 7, 18]) {
    const today = out(day, hour, 0);
    const tomorrow = out(day, hour, 1);
    assert.deepEqual(tomorrow.atoms, today.atoms);
    assert.deepEqual(tomorrow.bonds, today.bonds);
  }
});

test('hour 23 differs from hour 0 (the molecule keeps turning, no wrap in between)', () => {
  const day = carbonChain(8);
  assert.notDeepEqual(out(day, 23).atoms, out(day, 0).atoms);
});

test('a 2D molecule (dims 2) is not rotated: identical output at every hour', () => {
  const day = flatRing();
  const reference = out(day, 0);
  for (const hour of [1, 6, 12, 19, 23]) {
    const other = out(day, hour);
    assert.deepEqual(other.atoms, reference.atoms);
    assert.deepEqual(other.bonds, reference.bonds);
  }
});

// ---------- hydrogens ----------
test('hydrogens are kept at 40 atoms (the rule is n_atoms > 40)', () => {
  const day = alkaneLike(20, 20);
  assert.equal(day.atoms.length, 40);
  const result = out(day);
  assert.equal(result.atoms.length, 40);
  assert.equal(result.bonds.length, 39);
});

test('hydrogens are dropped above 40 atoms (50 atoms: 20 C + 30 H)', () => {
  const day = alkaneLike(20, 30);
  assert.equal(day.atoms.length, 50);
  const result = out(day);
  assert.equal(result.ok, true);
  assert.equal(result.atoms.length, 20);
});

test('bonds to dropped hydrogens are dropped too (only the 19 C-C bonds remain)', () => {
  const result = out(alkaneLike(20, 30));
  assert.equal(result.bonds.length, 19);
});

test('heavy_atoms counts non-hydrogen atoms', () => {
  assert.equal(out(alkaneLike(20, 30)).heavy_atoms, 20);
  assert.equal(out(water()).heavy_atoms, 1);
});

test('small molecules keep their hydrogens (methane: 5 atoms; bonds hidden behind an atom may be omitted, spec rule 5)', () => {
  const result = out(methane());
  assert.equal(result.atoms.length, 5);
  assert.ok(result.bonds.length >= 1 && result.bonds.length <= 4);
});

// ---------- labels ----------
test('labels: heteroatoms N and O carry their symbol, C and H are empty', () => {
  const result = out(glycine());
  const labels = result.atoms.map((a) => a[4]).filter(Boolean).sort();
  assert.deepEqual(labels, ['N', 'O', 'O']);
  assert.equal(result.atoms.filter((a) => !a[4]).length, 5, '2 C + 3 H without label');
});

test('labels: halogens, S, P and metals are labelled with their symbol', () => {
  const result = out(heteroZoo());
  const labels = result.atoms.map((a) => a[4]).filter(Boolean).sort();
  assert.deepEqual(labels, ['Cl', 'Fe', 'P', 'S']);
});

test('labels: a pure hydrocarbon has no labels', () => {
  const result = out(methane());
  assert.ok(result.atoms.every((a) => !a[4]));
});

// ---------- formula_tex ----------
test('formula_tex: C9H8O4 becomes C_{9}H_{8}O_{4}', () => {
  assert.equal(out(dayFile({ ...water(), formula: 'C9H8O4' })).formula_tex, 'C_{9}H_{8}O_{4}');
});

test('formula_tex: a count of 1 has no subscript (CH4 -> CH_{4})', () => {
  assert.equal(out(methane()).formula_tex, 'CH_{4}');
});

test('formula_tex: H2O -> H_{2}O (trailing single atom without subscript)', () => {
  assert.equal(out(water()).formula_tex, 'H_{2}O');
});

test('formula_tex: two-letter element with count (C2H5NO2 -> C_{2}H_{5}NO_{2}); Cl keeps no subscript', () => {
  assert.equal(out(glycine()).formula_tex, 'C_{2}H_{5}NO_{2}');
  assert.equal(out(dayFile({ ...water(), formula: 'CH3Cl' })).formula_tex, 'CH_{3}Cl');
});

test('formula_tex: multi-digit counts stay in one subscript (C20H30 -> C_{20}H_{30})', () => {
  assert.equal(out(alkaneLike(20, 30)).formula_tex, 'C_{20}H_{30}');
});

// ---------- story ----------
test('story: two sentences of a three-sentence extract', () => {
  const result = out(water());
  assert.equal(result.story, 'First sentence. Second sentence.');
});

test('story: a one-sentence extract stays whole', () => {
  const result = out(dayFile({ ...water(), story: 'Only one sentence here.' }));
  assert.equal(result.story, 'Only one sentence here.');
});

test('story: cut at a sentence end within 260 characters (two 200-char sentences -> first only)', () => {
  const first = sentence(200);
  const second = sentence(200);
  const result = out(dayFile({ ...water(), story: `${first} ${second}` }));
  assert.equal(result.story, first);
  assert.ok(result.story.length <= STORY_LIMIT);
});

test('story: never longer than 260 characters, also for one long sentence without end', () => {
  const result = out(dayFile({ ...water(), story: 'Wort '.repeat(200) }));
  assert.ok(result.story.length > 0);
  assert.ok(result.story.length <= STORY_LIMIT, `length ${result.story.length}`);
});

test('story: an abbreviation dot is not a sentence end ("Dr. Smith ...")', () => {
  const result = out(dayFile({ ...water(), story: 'Dr. Smith found it. It is useful. Third one.' }));
  assert.equal(result.story, 'Dr. Smith found it. It is useful.');
});

test('story: question and exclamation marks end sentences too', () => {
  const result = out(dayFile({ ...water(), story: 'Is it real? Yes! And more. Even more.' }));
  assert.equal(result.story, 'Is it real? Yes!');
});

// ---------- size budget ----------
test('size budget: the 50-atom molecule with a long story serializes to <= 4500 bytes', () => {
  const day = alkaneLike(20, 30);
  day.story = `${sentence(150)} ${sentence(150)} ${sentence(150)}`;
  const result = out(day, 10);
  assert.equal(result.ok, true);
  assert.ok(bytes(result) <= SIZE_LIMIT_BYTES, `${bytes(result)} bytes`);
});

test('size budget: a 60-heavy-atom chain stays within 4500 bytes', () => {
  const day = carbonChain(60);
  day.story = `${sentence(150)} ${sentence(150)}`;
  const result = out(day, 17);
  assert.equal(result.ok, true);
  assert.ok(bytes(result) <= SIZE_LIMIT_BYTES, `${bytes(result)} bytes`);
});

test('size budget acts: a 40-atom molecule (rule 4 keeps H) with a huge name is trimmed by dropping H (rule 8)', () => {
  const day = alkaneLike(10, 30); // 40 atoms, 10 heavy: rule 4 alone keeps every hydrogen
  day.name = 'Langername '.repeat(270).trim(); // about 3000 characters, so the untrimmed output exceeds 4500 bytes
  day.hook = 'h'.repeat(90);
  day.story = `${sentence(120)} ${sentence(120)}`;
  assert.equal(day.atoms.length, 40);
  const result = out(day, 8);
  assert.equal(result.ok, true);
  assert.ok(bytes(result) <= SIZE_LIMIT_BYTES, `${bytes(result)} bytes`);
  assert.equal(result.atoms.length, 10, 'only heavy atoms remain');
  assert.ok(result.atoms.every((a) => a[3] <= 9), 'no hydrogen shades (10..15) remain');
  assert.ok(result.bonds.length >= 1 && result.bonds.length <= 9, 'only C-C bonds remain (hidden ones may be omitted, spec rule 5)');
});

test('size budget: a dense 3D molecule with many hydrogens never exceeds 4500 bytes', () => {
  const day = alkaneLike(40, 40); // 80 atoms
  const result = out(day, 4);
  assert.ok(bytes(result) <= SIZE_LIMIT_BYTES, `${bytes(result)} bytes`);
});

// ---------- output fields ----------
test('output carries the descriptive fields and the credit line', () => {
  const result = out(water());
  assert.equal(result.ok, true);
  assert.equal(result.name, 'Testmolekül');
  assert.equal(result.category, 'curiosity');
  assert.equal(result.hook, 'Ein Test.');
  assert.equal(result.weight, 18.02); // spec: g/mol, 2 decimals
  assert.equal(result.credit, 'PubChem · Wikipedia (CC BY-SA)');
  assert.equal(result.n_atoms, 3);
});

// ---------- bad input and input forms ----------
test('bad input gives ok false and the failure message', () => {
  for (const bad of [undefined, null, 42, 'garbage', [], {}, { data: 'not json' }, { data: '{}' }, { atoms: 'x' }]) {
    const result = transform(bad, viennaHour(12));
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.equal(result.message, FAILURE_MESSAGE);
  }
});

test('a day file without atoms gives ok false', () => {
  const result = out(dayFile({ atoms: [], bonds: [] }));
  assert.equal(result.ok, false);
  assert.equal(result.message, FAILURE_MESSAGE);
});

test('never throws on garbage (malformed atoms, bonds, story, time zone)', () => {
  const garbage = [
    withZone(dayFile({ atoms: [['C', 'a', 'b', 'c']], bonds: [[0, 5, 1]] })),
    withZone(dayFile({ atoms: [null, 5, 'x'], bonds: [null] })),
    withZone(dayFile({ atoms: [['C', 0, 0, 0]], bonds: [[0, 0, 1], [9, 9, 9]] })),
    withZone(dayFile({ story: 12345, formula: null, name: {} })),
    { ...water(), trmnl: { user: { time_zone_iana: 'Mars/Olympus' } } },
    { ...water(), trmnl: 'x' },
    { data: '{"atoms":[[1,2,3]]}' },
    { data: 123 },
    { data: '[1,2,3]' },
    Symbol('s'),
    () => 1,
  ];
  for (const input of garbage) {
    let result;
    assert.doesNotThrow(() => { result = transform(input, viennaHour(12)); });
    assert.equal(typeof result, 'object');
    assert.equal(typeof result.ok, 'boolean');
  }
});

test('never throws on a circular object', () => {
  const circular = withZone(water());
  circular.self = circular;
  assert.doesNotThrow(() => transform(circular, viennaHour(12)));
});

test('accepts {data: <json string>} and gives the same result as the parsed object', () => {
  const day = withZone(glycine());
  const direct = transform(day, viennaHour(9));
  const wrapped = transform({ data: JSON.stringify(glycine()), trmnl: day.trmnl }, viennaHour(9));
  assert.equal(wrapped.ok, true);
  assert.deepEqual(wrapped, direct);
});

test('an unknown time zone does not break a good day file', () => {
  const result = transform({ ...water(), trmnl: { user: { time_zone_iana: 'Nowhere/Land' } } }, viennaHour(12));
  assert.equal(result.ok, true);
});

// ---------- run() ----------
test('run() has the same shape (keys) as transform() on good input', () => {
  const input = withZone(glycine());
  const fromRun = run(input);
  const fromTransform = transform(input, viennaHour(12));
  assert.equal(fromRun.ok, true);
  assert.deepEqual(Object.keys(fromRun).sort(), Object.keys(fromTransform).sort());
});

test('run() has the same shape as transform() on bad input', () => {
  const fromRun = run('garbage');
  const fromTransform = transform('garbage', viennaHour(12));
  assert.deepEqual(fromRun, fromTransform);
});

test('run() never throws on garbage', () => {
  for (const bad of [undefined, null, 7, 'x', {}, { data: '{' }]) {
    assert.doesNotThrow(() => run(bad));
  }
});

// ---------- day choice by local date (two day files, spec "Polling and day choice") ----------
// Written from the spec only. Input: { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }.
const NEW_YEAR_UTC = new Date(Date.UTC(2026, 11, 31, 23, 30)); // Vienna 2027-01-01 00:30, New York 2026-12-31 18:30
const VIENNA_ZONE = 'Europe/Vienna';
const NEW_YORK_ZONE = 'America/New_York';

function dated(date, name) {
  return { date, ...water(), name };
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
  assert.equal(pick({ ...water(), name: 'U' }, dated('06-15', 'B'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'B');
});

test('day choice: an undated file alone is shown', () => {
  const o = pick({ ...water(), name: 'Alone' }, undefined, NEW_YORK_ZONE, NEW_YEAR_UTC);
  assert.equal(o.ok, true);
  assert.equal(o.name, 'Alone');
});

test('day choice: a dated file alone is shown whatever its date', () => {
  assert.equal(pick(undefined, dated('06-15', 'Alone'), NEW_YORK_ZONE, NEW_YEAR_UTC).name, 'Alone');
});

test('rotation follows the local hour: 10:00 in Vienna and 10:00 in New York give the same picture', () => {
  const rod = dated('12-02', 'Rod');
  rod.atoms = [['C', 1, 0, 0], ['C', -1, 0, 0]];
  rod.bonds = [[0, 1, 1]];
  const vienna10 = pick(rod, undefined, VIENNA_ZONE, new Date(Date.UTC(2026, 11, 2, 9, 0))); // 10:00 CET
  const newYork10 = pick(rod, undefined, NEW_YORK_ZONE, new Date(Date.UTC(2026, 11, 2, 15, 0))); // 10:00 EST
  const newYork4 = pick(rod, undefined, NEW_YORK_ZONE, new Date(Date.UTC(2026, 11, 2, 9, 0))); // 04:00 EST
  assert.deepEqual(vienna10.atoms, newYork10.atoms);
  assert.notDeepEqual(vienna10.atoms, newYork4.atoms);
});

test('rotation at local hour 10 (150 deg) of a rod along x: x spread = cos 150 * 2, y spread = sin 150 * sin 20 * 2', () => {
  // hand values: dx = 1.732, dy = 0.342 (Angstrom); the ratio dy/dx = 0.1975 survives the uniform scaling
  const rod = dated('12-02', 'Rod');
  rod.atoms = [['C', 1, 0, 0], ['C', -1, 0, 0]];
  rod.bonds = [[0, 1, 1]];
  const o = pick(rod, undefined, VIENNA_ZONE, new Date(Date.UTC(2026, 11, 2, 9, 0)));
  const [a, b] = o.atoms;
  const ratio = Math.abs(a[1] - b[1]) / Math.abs(a[0] - b[0]);
  assert.ok(Math.abs(ratio - 0.1975) < 0.02, `ratio ${ratio}`);
});

test('story: a single digit before the dot ends a sentence, "St. Louis" and "e.g." do not', () => {
  const digit = out(dayFile({ ...water(), story: 'It freezes at 0. Ice floats. Third one.' }));
  assert.equal(digit.story, 'It freezes at 0. Ice floats.');
  const abbreviation = out(dayFile({ ...water(), story: 'Made in St. Louis, e.g. in bulk. Second one. Third one.' }));
  assert.equal(abbreviation.story, 'Made in St. Louis, e.g. in bulk. Second one.');
});
