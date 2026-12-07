// Tests for the checks of scripts/build-molecules.mjs, written from docs/specs/molecule-of-the-day.md only
// (data pipeline step 2, "Checks": the formula from the atoms must match PubChem's MolecularFormula; the build
// fails on any mismatch). Assumed named exports: formulaFromAtoms(atoms), checkMolecule(record).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formulaFromAtoms, checkMolecule } from '../../../scripts/build-molecules.mjs';

// ---------- fixtures ----------
const WATER_ATOMS = [['O', 0, 0, 0], ['H', 0.757, 0.586, 0], ['H', -0.757, 0.586, 0]];

function record(overrides = {}) {
  return {
    cid: 962,
    name: 'Wasser',
    category: 'life',
    hook: 'Ohne es kein Leben.',
    formula: 'H2O',
    weight: 18.015,
    iupac: 'oxidane',
    story: 'Water is an inorganic compound. It is transparent.',
    atoms: WATER_ATOMS,
    bonds: [[0, 1, 1], [0, 2, 1]],
    dims: 3,
    // spec: the check also requires an existing, non-disambiguation Wikipedia page
    wiki: { type: 'standard', extract: 'Water is an inorganic compound. It is transparent.' },
    source: { pubchem: 'https://pubchem.ncbi.nlm.nih.gov/compound/962', wiki: 'https://en.wikipedia.org/wiki/Water' },
    ...overrides,
  };
}

// A check "fails" if it throws or returns a falsy value, {ok: false}, or a non-empty error list.
function failed(fn) {
  let result;
  try {
    result = fn();
  } catch (error) {
    return true;
  }
  if (result === false) return true;
  if (Array.isArray(result)) return result.length > 0;
  if (result && typeof result === 'object' && 'ok' in result) return result.ok === false;
  return false;
}

// ---------- formulaFromAtoms ----------
test('formulaFromAtoms: water gives H2O', () => {
  assert.equal(formulaFromAtoms(WATER_ATOMS), 'H2O');
});

test('formulaFromAtoms: carbon first, hydrogen second (Hill order), count 1 has no digit', () => {
  const methane = [['H', 1, 1, 1], ['C', 0, 0, 0], ['H', 1, -1, -1], ['H', -1, 1, -1], ['H', -1, -1, 1]];
  assert.equal(formulaFromAtoms(methane), 'CH4');
});

test('formulaFromAtoms: heteroatoms follow alphabetically (glycine C2H5NO2)', () => {
  const atoms = [
    ['O', 0, 0, 0], ['N', 1, 0, 0], ['C', 2, 0, 0], ['C', 3, 0, 0], ['O', 4, 0, 0],
    ['H', 0, 1, 0], ['H', 1, 1, 0], ['H', 2, 1, 0], ['H', 3, 1, 0], ['H', 4, 1, 0],
  ];
  assert.equal(formulaFromAtoms(atoms), 'C2H5NO2');
});

// ---------- checkMolecule ----------
test('checkMolecule: a consistent record passes', () => {
  assert.equal(failed(() => checkMolecule(record())), false);
});

test('checkMolecule: a formula mismatch fails (atoms are H2O, PubChem says H2O2)', () => {
  assert.equal(failed(() => checkMolecule(record({ formula: 'H2O2' }))), true);
});

test('checkMolecule: a formula mismatch fails when an atom is missing from the 3D record', () => {
  const missingHydrogen = record({ atoms: WATER_ATOMS.slice(0, 2), bonds: [[0, 1, 1]] });
  assert.equal(failed(() => checkMolecule(missingHydrogen)), true);
});

test('checkMolecule: a different element with the same count fails (formula says H2S)', () => {
  assert.equal(failed(() => checkMolecule(record({ formula: 'H2S' }))), true);
});

// ---------- day files named MM-DD (spec: 366 files, `date` equals the name, cycle day N = day N of 2028) ----------
import * as buildModule from '../../../scripts/build-molecules.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DAYS_DIR = fileURLToPath(new URL('../data/days/', import.meta.url));

test('day files: 366 files named MM-DD.json, each with a date field equal to its name', () => {
  const names = readdirSync(DAYS_DIR).filter((f) => /^\d\d-\d\d\.json$/.test(f)).sort();
  assert.equal(names.length, 366);
  for (const file of names) {
    assert.match(file, /^\d\d-\d\d\.json$/);
    const day = JSON.parse(readFileSync(DAYS_DIR + file, 'utf8'));
    assert.equal(day.date, file.replace('.json', ''), file);
  }
});

test('day files: 02-29 exists', () => {
  assert.ok(readdirSync(DAYS_DIR).includes('02-29.json'));
});

// hand count of 2028 (leap): January 31 days, so day 32 = 02-01; February 29, so day 60 = 02-29, day 61 = 03-01
for (const [day, expected] of [[1, '01-01'], [31, '01-31'], [32, '02-01'], [59, '02-28'], [60, '02-29'], [61, '03-01'], [366, '12-31']]) {
  test(`monthDayOfLeapDay(${day}) is ${expected}`, { skip: typeof buildModule.monthDayOfLeapDay !== 'function' }, () => {
    assert.equal(buildModule.monthDayOfLeapDay(day), expected);
  });
}

// ---------- family-safe calendar (spec: "Family-safe calendar" and the family-safe option) ----------
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { checkEntry, buildSafeSchedule, circularDayDistance } from '../../../scripts/build-molecules.mjs';

const DATA_DIR = fileURLToPath(new URL('../data/', import.meta.url));
const SETTINGS_FILE = fileURLToPath(new URL('../src/settings.yml', import.meta.url));
const SAFE_CATEGORIES = ['life', 'food & scent', 'colour', 'atmosphere', 'curiosity']; // spec: replacement categories
const SAFE_EXCLUDED_NAMES = ['Tetrodotoxin', 'Batrachotoxin'];
const MOLECULES = JSON.parse(readFileSync(DATA_DIR + 'molecules.json', 'utf8'));
const BY_CID = new Map(MOLECULES.map((m) => [m.cid, m]));
const MONTH_DAYS = readdirSync(DAYS_DIR).filter((f) => /^\d\d-\d\d\.json$/.test(f)).map((f) => f.replace('.json', '')).sort();

const VALID_ENTRY = { cid: 962, name: 'Wasser', wiki: 'Water', category: 'life', hook: 'Ohne es kein Leben.' };

test('checkEntry: a non-boolean sensitive flag is rejected', () => {
  assert.ok(checkEntry({ ...VALID_ENTRY, sensitive: 'yes' }).length > 0);
});

test('checkEntry: sensitive true is accepted', () => {
  assert.deepEqual(checkEntry({ ...VALID_ENTRY, sensitive: true }), []);
});

test('safe day files: 366 files named MM-DD-safe.json, each with a date field equal to its name', () => {
  const names = readdirSync(DAYS_DIR).filter((f) => /^\d\d-\d\d-safe\.json$/.test(f)).sort();
  assert.equal(names.length, 366);
  for (const file of names) {
    const day = JSON.parse(readFileSync(DAYS_DIR + file, 'utf8'));
    assert.equal(day.date, file.replace('-safe.json', ''), file);
  }
});

test('safe day files: none shows a molecule flagged sensitive in molecules.json', () => {
  const sensitiveCids = new Set(MOLECULES.filter((m) => m.sensitive === true).map((m) => m.cid));
  assert.ok(sensitiveCids.size > 0);
  for (const monthDay of MONTH_DAYS) {
    const day = JSON.parse(readFileSync(`${DAYS_DIR}${monthDay}-safe.json`, 'utf8'));
    assert.equal(sensitiveCids.has(day.cid), false, monthDay);
  }
});

test('safe day files: every replacement is from an allowed category and not a named toxin', () => {
  let replacements = 0;
  for (const monthDay of MONTH_DAYS) {
    const plain = readFileSync(`${DAYS_DIR}${monthDay}.json`, 'utf8');
    const safe = readFileSync(`${DAYS_DIR}${monthDay}-safe.json`, 'utf8');
    if (safe === plain) continue;
    replacements += 1;
    const entry = BY_CID.get(JSON.parse(safe).cid);
    assert.ok(entry, monthDay);
    assert.ok(SAFE_CATEGORIES.includes(entry.category), `${monthDay}: ${entry.name} is ${entry.category}`);
    assert.equal(SAFE_EXCLUDED_NAMES.includes(entry.name), false, `${monthDay}: ${entry.name}`);
  }
  assert.ok(replacements > 0);
});

test('safe day files: a day with an unflagged molecule is byte-identical to the plain file', () => {
  let identical = 0;
  for (const monthDay of MONTH_DAYS) {
    const plainText = readFileSync(`${DAYS_DIR}${monthDay}.json`, 'utf8');
    const entry = BY_CID.get(JSON.parse(plainText).cid);
    if (entry.sensitive === true) continue;
    assert.equal(readFileSync(`${DAYS_DIR}${monthDay}-safe.json`, 'utf8'), plainText, monthDay);
    identical += 1;
  }
  assert.ok(identical > 300);
});

// ---------- buildSafeSchedule on small fixtures ----------
const DAYS = 40;
const SENSITIVE_DAYS = [0, 5, 8, 11, 14, 20, 39];

function makeSchedule(sensitiveDays = SENSITIVE_DAYS, days = DAYS) {
  return Array.from({ length: days }, (_, i) => ({
    entry: {
      cid: i + 1,
      name: `Molecule ${i}`,
      category: i % 2 === 0 ? 'life' : 'medicine',
      ...(sensitiveDays.includes(i) ? { sensitive: true } : {}),
    },
  }));
}
const OPTIONS = { seed: 7, reuseDays: 10, nearDays: 3 };
const names = (items) => items.map((item) => item.entry.name);

test('buildSafeSchedule: keeps the length and leaves no sensitive item', () => {
  const result = buildSafeSchedule(makeSchedule(), OPTIONS);
  assert.equal(result.length, DAYS);
  assert.equal(result.some((item) => item.entry.sensitive === true), false);
});

test('buildSafeSchedule: non-sensitive days keep their item', () => {
  const schedule = makeSchedule();
  const result = buildSafeSchedule(schedule, OPTIONS);
  schedule.forEach((item, i) => {
    if (item.entry.sensitive !== true) assert.equal(result[i].entry.name, item.entry.name, `day ${i}`);
  });
});

test('buildSafeSchedule: no replacement is reused within reuseDays', () => {
  // small pool (6 non-sensitive items, 6 sensitive days) and nearDays 0 (nearness rule off): only reuseDays keeps
  // the replacements of close days apart
  const sensitiveDays = [0, 2, 4, 6, 8, 10];
  const reuseDays = 5;
  const result = buildSafeSchedule(makeSchedule(sensitiveDays, 12), { seed: 7, reuseDays, nearDays: 0 });
  for (const a of sensitiveDays) {
    for (const b of sensitiveDays) {
      if (a < b && circularDayDistance(a, b, 12) < reuseDays) {
        assert.notEqual(result[a].entry.name, result[b].entry.name, `days ${a} and ${b}`);
      }
    }
  }
});

test('buildSafeSchedule: a replacement is not shown on another day within nearDays (also across the year end)', () => {
  const result = buildSafeSchedule(makeSchedule(), OPTIONS);
  for (const d of SENSITIVE_DAYS) {
    for (let e = 0; e < DAYS; e += 1) {
      if (e !== d && circularDayDistance(d, e, DAYS) <= OPTIONS.nearDays) {
        assert.notEqual(result[d].entry.name, result[e].entry.name, `days ${d} and ${e}`);
      }
    }
  }
});

test('buildSafeSchedule: the same seed gives the same schedule', () => {
  assert.deepEqual(names(buildSafeSchedule(makeSchedule(), OPTIONS)), names(buildSafeSchedule(makeSchedule(), OPTIONS)));
});

test('buildSafeSchedule: throws when every item is sensitive', () => {
  const allDays = Array.from({ length: DAYS }, (_, i) => i);
  assert.throws(() => buildSafeSchedule(makeSchedule(allDays), OPTIONS));
});

test('buildSafeSchedule: does not throw when no day is sensitive and every item is', () => {
  assert.doesNotThrow(() => buildSafeSchedule(makeSchedule([]), OPTIONS));
});

test('buildSafeSchedule: allow restricts the replacement pool', () => {
  const allow = (entry) => entry.category === 'life';
  const result = buildSafeSchedule(makeSchedule(), { ...OPTIONS, allow });
  for (const d of SENSITIVE_DAYS) assert.equal(result[d].entry.category, 'life', `day ${d}`);
});

// ---------- circularDayDistance ----------
test('circularDayDistance: the last and the first day are 1 apart', () => {
  assert.equal(circularDayDistance(0, 365, 366), 1);
  assert.equal(circularDayDistance(365, 0, 366), 1);
});

test('circularDayDistance: ordinary distances and the maximum', () => {
  assert.equal(circularDayDistance(10, 12, 366), 2);
  assert.equal(circularDayDistance(0, 183, 366), 183);
});

// ---------- polling suffix (settings.yml polling_url, rendered with liquidjs) ----------
function loadLiquid() {
  const candidates = [
    fileURLToPath(new URL('../../../package.json', import.meta.url)),
    // optional extra location, e.g. an npx cache: LIQUIDJS_DIR=<dir containing node_modules/liquidjs>/
    ...(process.env.LIQUIDJS_DIR ? [process.env.LIQUIDJS_DIR] : []),
  ];
  for (const base of candidates) {
    try {
      return createRequire(base).resolve('liquidjs') && createRequire(base)('liquidjs');
    } catch (error) {
      // try the next location
    }
  }
  return null;
}
const liquid = loadLiquid();

function renderPollingLines(variables) {
  const text = readFileSync(SETTINGS_FILE, 'utf8');
  const lines = text.split('\n').filter((line) => line.includes('/data/days/'));
  const engine = new liquid.Liquid();
  return lines.map((line) => engine.parseAndRenderSync(line.trim(), variables));
}

for (const [label, variables, safe] of [['unset', {}, true], ['"no"', { include_sensitive: 'no' }, true], ['"yes"', { include_sensitive: 'yes' }, false]]) {
  test(`polling_url: include_sensitive ${label} gives ${safe ? '-safe.json' : 'MM-DD.json'} on both URLs`, { skip: !liquid }, () => {
    const lines = renderPollingLines(variables);
    assert.equal(lines.length, 2);
    for (const line of lines) {
      if (safe) assert.match(line, /\/\d\d-\d\d-safe\.json$/);
      else assert.match(line, /\/\d\d-\d\d\.json$/);
    }
  });
}
