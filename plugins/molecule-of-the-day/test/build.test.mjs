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
  const names = readdirSync(DAYS_DIR).filter((f) => f.endsWith('.json')).sort();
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
