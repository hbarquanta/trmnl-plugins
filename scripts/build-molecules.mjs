#!/usr/bin/env node
// Build script for the TRMNL plugin "Molecule of the Day" (run by hand or in CI, never at render time).
// Reads the curated list, fetches PubChem (3D, else 2D, plus properties) and the Wikipedia summary,
// runs the checks and writes data/days/MM-DD.json (366 calendar dates, 02-29 included), the family-safe
// data/days/MM-DD-safe.json (same dates, entries flagged "sensitive" replaced) and data/index.json.
// Spec: docs/specs/molecule-of-the-day.md
//
// Usage: node scripts/build-molecules.mjs [--limit N] [--offline DIR] [--cache DIR] [--list FILE] [--out DIR]
//   --limit N      only the first N molecules of the list (testing)
//   --offline DIR  read cached responses from DIR instead of fetching
//   --cache DIR    save fetched responses to DIR
//   --list FILE    curated list (default plugins/molecule-of-the-day/data/molecules.json)
//   --out DIR      data directory to write days/ and index.json into (default plugins/molecule-of-the-day/data)
// Cache file names: pubchem3d_<cid>.json, pubchem2d_<cid>.json, props_<cid>.json, wiki_<title>.json
// (<title> = wiki title with spaces as underscores, URL-encoded).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  userAgent: 'trmnl-molecule-of-the-day-build/1.0 (+https://github.com/hbarquanta/trmnl-plugins)',
  pauseMs: 250, // milliseconds between two requests (sequential, polite)
  retries: 2, // extra attempts after HTTP 429 / 5xx
  retryWaitMs: 2000, // milliseconds before a retry
  maxHeavyAtoms: 60, // molecules with more non-hydrogen atoms are excluded
  maxDayFileBytes: 12000, // bytes per day file
  daysPerYear: 366, // calendar-date files 01-01..12-31 incl. 02-29 (day N of the cycle = day N of leapYear)
  leapYear: 2028, // leap year whose day N names the date of cycle day N (keeps the old day-of-year mapping)
  seed: 20261129, // seed of the shuffled cycle (fixed: reproducible)
  safeSeed: 20261203, // seed of the replacement choice in the family-safe calendar (fixed: reproducible)
  safeReuseDays: 30, // days; a replacement molecule is not used as replacement again within this distance
  safeNearDays: 10, // days; a replacement is not a molecule already shown within this distance in the safe calendar
  // replacements come only from these categories, minus the named toxins (a stand-in for a drug should not be a poison)
  safeReplacementCategories: ['life', 'food & scent', 'colour', 'atmosphere', 'curiosity'],
  safeReplacementExclude: ['Tetrodotoxin', 'Batrachotoxin'],
  coordDecimals: 3, // decimals of coordinates in Angstrom
  coordDecimalsSmall: 2, // decimals if the day file is too large
  storyShrinkChars: 800, // characters; story cut if the day file is still too large
  maxHookChars: 90,
  categories: ['medicine', 'life', 'materials', 'atmosphere', 'food & scent', 'colour', 'energy', 'history', 'curiosity'],
  pubchem: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid',
  pubchemPage: 'https://pubchem.ncbi.nlm.nih.gov/compound',
  wikiSummary: 'https://en.wikipedia.org/api/rest_v1/page/summary',
  wikiPage: 'https://en.wikipedia.org/wiki',
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_DATA_DIR = path.join(REPO_DIR, 'plugins', 'molecule-of-the-day', 'data');

// Element symbols by atomic number (index = Z).
const SYMBOLS = ['', 'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
  'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
  'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe',
  'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu',
  'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn',
  'Fr', 'Ra', 'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr',
  'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og'];

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Parse a PubChem PUG REST record (record/JSON) into atoms and bonds.
 * @param {object} record - parsed JSON with PC_Compounds[0].
 * @returns {{atoms: Array, bonds: Array, dims: number}} atoms [symbol, x, y, z] in Angstrom
 *   (z = 0 for a 2D record), bonds [i, j, order] with 0-based atom indices, dims 3 or 2.
 * @throws {Error} if the record has no atoms or no coordinates.
 */
export function parsePubchemRecord(record) {
  const compound = record && Array.isArray(record.PC_Compounds) ? record.PC_Compounds[0] : undefined;
  if (!compound || !compound.atoms || !Array.isArray(compound.atoms.aid)) {
    throw new Error('record has no atoms');
  }
  const aids = compound.atoms.aid;
  const elements = compound.atoms.element;
  const coords = Array.isArray(compound.coords) ? compound.coords[0] : undefined;
  const conformer = coords && Array.isArray(coords.conformers) ? coords.conformers[0] : undefined;
  if (!conformer || !Array.isArray(conformer.x) || !Array.isArray(conformer.y)) {
    throw new Error('record has no coordinates');
  }
  const hasZ = Array.isArray(conformer.z);
  const coordAids = coords.aid;

  const indexOfAid = new Map();
  aids.forEach((aid, index) => indexOfAid.set(aid, index));

  const atoms = aids.map((aid, index) => {
    const symbol = SYMBOLS[elements[index]];
    if (!symbol) {
      throw new Error(`unknown element number ${elements[index]}`);
    }
    return [symbol, 0, 0, 0];
  });
  coordAids.forEach((aid, k) => {
    const index = indexOfAid.get(aid);
    if (index === undefined) {
      throw new Error(`coordinate for unknown atom ${aid}`);
    }
    atoms[index][1] = conformer.x[k];
    atoms[index][2] = conformer.y[k];
    atoms[index][3] = hasZ ? conformer.z[k] : 0;
  });

  const bonds = [];
  if (compound.bonds && Array.isArray(compound.bonds.aid1)) {
    compound.bonds.aid1.forEach((aid1, k) => {
      bonds.push([indexOfAid.get(aid1), indexOfAid.get(compound.bonds.aid2[k]), compound.bonds.order[k]]);
    });
  }
  return { atoms, bonds, dims: hasZ ? 3 : 2 };
}

/**
 * Molecular formula in Hill order from the atom list.
 * @param {Array} atoms - atoms [symbol, x, y, z].
 * @returns {string} Hill formula: C first, H second, rest alphabetical (all alphabetical without C).
 */
export function formulaFromAtoms(atoms) {
  const counts = {};
  for (const atom of atoms) {
    counts[atom[0]] = (counts[atom[0]] || 0) + 1;
  }
  const symbols = Object.keys(counts);
  let ordered;
  if (counts.C) {
    const rest = symbols.filter((symbol) => symbol !== 'C' && symbol !== 'H').sort();
    ordered = ['C'].concat(counts.H ? ['H'] : [], rest);
  } else {
    ordered = symbols.sort();
  }
  return ordered.map((symbol) => symbol + (counts[symbol] > 1 ? counts[symbol] : '')).join('');
}

/**
 * Number of non-hydrogen atoms.
 * @param {Array} atoms - atoms [symbol, x, y, z].
 * @returns {number} heavy atom count.
 */
export function heavyAtomCount(atoms) {
  return atoms.filter((atom) => atom[0] !== 'H').length;
}

/**
 * Run the checks for one molecule.
 * @param {object} args - { atoms, formula (PubChem MolecularFormula), wiki (summary JSON or null),
 *   maxHeavyAtoms (optional, default CONFIG.maxHeavyAtoms) }.
 * @returns {{ok: boolean, excluded: boolean, errors: string[]}} errors are build failures;
 *   excluded = too many heavy atoms (left out of the cycle, not an error).
 */
export function checkMolecule({ atoms, formula, wiki, maxHeavyAtoms = CONFIG.maxHeavyAtoms }) {
  const errors = [];
  const fromAtoms = formulaFromAtoms(atoms);
  const reference = typeof formula === 'string' ? formula.replace(/[+-]\d*$/, '') : '';
  if (fromAtoms !== reference) {
    errors.push(`formula mismatch: atoms give ${fromAtoms}, PubChem says ${formula}`);
  }
  if (!wiki || typeof wiki !== 'object') {
    errors.push('Wikipedia page missing');
  } else {
    if (wiki.type === 'disambiguation') {
      errors.push('Wikipedia page is a disambiguation page');
    }
    if (typeof wiki.extract !== 'string' || wiki.extract.trim() === '') {
      errors.push('Wikipedia extract is empty');
    }
  }
  const excluded = heavyAtomCount(atoms) > maxHeavyAtoms;
  return { ok: errors.length === 0, excluded, errors };
}

/**
 * Validate the fields of one curated list entry.
 * @param {object} entry - { cid, name, wiki, category, hook }.
 * @returns {string[]} problems (empty if fine).
 */
export function checkEntry(entry) {
  const problems = [];
  if (!entry || !Number.isInteger(entry.cid) || entry.cid <= 0) {
    problems.push('cid must be a positive integer');
  }
  for (const field of ['name', 'wiki', 'hook']) {
    if (!entry || typeof entry[field] !== 'string' || entry[field].trim() === '') {
      problems.push(`${field} missing`);
    }
  }
  if (entry && !CONFIG.categories.includes(entry.category)) {
    problems.push(`category "${entry.category}" not allowed`);
  }
  if (entry && typeof entry.hook === 'string' && entry.hook.length > CONFIG.maxHookChars) {
    problems.push(`hook longer than ${CONFIG.maxHookChars} characters`);
  }
  if (entry && 'sensitive' in entry && typeof entry.sensitive !== 'boolean') {
    problems.push('sensitive must be true or false');
  }
  return problems;
}

/**
 * Seeded pseudo-random generator (mulberry32).
 * @param {number} seed - integer seed.
 * @returns {function(): number} generator of numbers in [0, 1).
 */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seeded Fisher-Yates shuffle (returns a new array).
 * @param {Array} items - input array.
 * @param {number} seed - integer seed.
 * @returns {Array} shuffled copy.
 */
export function seededShuffle(items, seed) {
  const random = seededRandom(seed);
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Assign molecules to the days 1..days by cycling through the shuffled order.
 * @param {Array} items - molecules.
 * @param {number} days - number of days (366).
 * @param {number} seed - integer seed.
 * @returns {Array} array of length `days`; element d-1 is the molecule of day d.
 */
export function assignDays(items, days, seed) {
  const order = seededShuffle(items, seed);
  return Array.from({ length: days }, (unused, d) => order[d % order.length]);
}

/**
 * Distance in days between two days of a circular year (the calendar repeats, 12-31 is next to 01-01).
 * @param {number} a - day index 0..days-1.
 * @param {number} b - day index 0..days-1.
 * @param {number} days - days in the circle (366).
 * @returns {number} days between a and b, 0..days/2.
 */
export function circularDayDistance(a, b, days) {
  const forward = (((a - b) % days) + days) % days;
  return Math.min(forward, days - forward);
}

/**
 * Family-safe calendar: every day whose item is flagged sensitive (item.entry.sensitive === true) gets a
 * replacement from the non-sensitive items (optionally only those passing `allow`, e.g. harmless categories); all
 * other days keep their item (same day mapping).
 * Days are filled in calendar order; for each a seeded shuffle of the non-sensitive items is tried in turn and the
 * first one is taken that (a) was not used as a replacement within `reuseDays` days and (b) is not shown on any other
 * day within `nearDays` days of the safe calendar (distances on the circular year). If no item meets both, (a) is
 * dropped; if still none, (b) is dropped too (only possible with a very short list).
 * @param {Array} schedule - items of days 1..n (element d-1 = day d), each { entry, ... }.
 * @param {{seed: number, reuseDays: number, nearDays: number, allow?: Function}} options - seed, distances in days,
 *   and an optional filter (entry => boolean) on the replacement pool; default: every non-sensitive item.
 * @returns {Array} items of days 1..n with no sensitive item; same length as `schedule`.
 * @throws {Error} if a sensitive day exists but no item is non-sensitive.
 */
export function buildSafeSchedule(schedule, { seed, reuseDays, nearDays, allow = () => true }) {
  const days = schedule.length;
  const isSensitive = (item) => Boolean(item && item.entry && item.entry.sensitive === true);
  const pool = [];
  schedule.forEach((item) => {
    if (!isSensitive(item) && allow(item.entry) && !pool.includes(item)) {
      pool.push(item);
    }
  });
  const safe = schedule.map((item) => (isSensitive(item) ? null : item));
  if (safe.includes(null) && pool.length === 0) {
    throw new Error('no non-sensitive molecule to replace a sensitive day with');
  }
  const random = seededRandom(seed);
  const replacedOn = []; // [day index, item] of the replacements made so far
  for (let d = 0; d < days; d += 1) {
    if (safe[d] !== null) {
      continue;
    }
    const order = seededShuffle(pool, Math.floor(random() * 4294967296));
    const reusedNearby = (item) => replacedOn.some(([day, used]) => used === item && circularDayDistance(day, d, days) < reuseDays);
    const shownNearby = (item) => safe.some((other, day) => other === item && day !== d && circularDayDistance(day, d, days) <= nearDays);
    const choice = order.find((item) => !reusedNearby(item) && !shownNearby(item))
      || order.find((item) => !shownNearby(item))
      || order[0];
    safe[d] = choice;
    replacedOn.push([d, choice]);
  }
  return safe;
}

/**
 * Round a number to a number of decimals.
 * @param {number} value - number.
 * @param {number} decimals - decimals.
 * @returns {number} rounded value.
 */
export function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor || 0;
}

/**
 * Cut a story to a maximum length at a space, with an ellipsis.
 * @param {string} text - story.
 * @param {number} limit - maximum characters.
 * @returns {string} text of at most `limit` characters.
 */
export function cutStory(text, limit) {
  if (text.length <= limit) {
    return text;
  }
  const head = text.slice(0, limit - 1);
  const cut = head.includes(' ') ? head.slice(0, head.lastIndexOf(' ')) : head;
  return cut.replace(/[\s.,;:!?-]+$/, '') + '…';
}

/**
 * Build the day-file object.
 * @param {object} entry - curated entry { cid, name, wiki, category, hook }.
 * @param {object} data - { atoms, bonds, dims, formula, weight, iupac, story }.
 * @param {number} decimals - coordinate decimals.
 * @returns {object} day file content (key order as in the spec).
 */
export function buildDayRecord(entry, data, decimals = CONFIG.coordDecimals) {
  return {
    cid: entry.cid,
    name: entry.name,
    category: entry.category,
    hook: entry.hook,
    formula: data.formula,
    weight: data.weight,
    iupac: data.iupac,
    story: data.story,
    atoms: data.atoms.map((atom) => [atom[0], roundTo(atom[1], decimals), roundTo(atom[2], decimals), roundTo(atom[3], decimals)]),
    bonds: data.bonds,
    dims: data.dims,
    source: {
      pubchem: `${CONFIG.pubchemPage}/${entry.cid}`,
      wiki: `${CONFIG.wikiPage}/${encodeURIComponent(entry.wiki.replace(/ /g, '_'))}`,
    },
  };
}

/**
 * Serialise a day record within the size limit: fewer decimals, then a shorter story.
 * @param {object} entry - curated entry.
 * @param {object} data - see buildDayRecord.
 * @returns {{text: string, bytes: number}|null} JSON text and size, or null if it cannot fit.
 */
export function fitDayRecord(entry, data) {
  const attempts = [
    { decimals: CONFIG.coordDecimals, storyLimit: Infinity },
    { decimals: CONFIG.coordDecimalsSmall, storyLimit: Infinity },
    { decimals: CONFIG.coordDecimalsSmall, storyLimit: CONFIG.storyShrinkChars },
  ];
  for (const attempt of attempts) {
    const story = cutStory(data.story, attempt.storyLimit);
    const record = buildDayRecord(entry, { ...data, story }, attempt.decimals);
    const text = JSON.stringify(record);
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes <= CONFIG.maxDayFileBytes) {
      return { text, bytes };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Fetching (sequential, polite) and cache
// ---------------------------------------------------------------------------------------------

/**
 * Wait.
 * @param {number} ms - milliseconds.
 * @returns {Promise<void>} resolves after the pause.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Cache file name for a wiki title.
 * @param {string} title - Wikipedia title.
 * @returns {string} file name.
 */
export function wikiCacheName(title) {
  return `wiki_${encodeURIComponent(title.replace(/ /g, '_'))}.json`;
}

/**
 * Source of responses: network (optionally cached to disk) or a cache directory (offline).
 * @param {{offlineDir?: string, cacheDir?: string}} options - modes.
 * @returns {{get: function(string, string, string): Promise<object|null>}} get(name, url) -> parsed JSON or null for 404.
 */
export function makeSource({ offlineDir, cacheDir }) {
  let lastRequest = 0;

  async function fetchJson(url) {
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const wait = lastRequest + CONFIG.pauseMs - Date.now();
      if (wait > 0) {
        await sleep(wait);
      }
      lastRequest = Date.now();
      const response = await fetch(url, { headers: { 'User-Agent': CONFIG.userAgent, Accept: 'application/json' } });
      if (response.status === 404) {
        return null;
      }
      if (response.ok) {
        return response.text();
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === CONFIG.retries) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      await sleep(CONFIG.retryWaitMs);
    }
    return null;
  }

  return {
    async get(name, url) {
      if (offlineDir) {
        const file = path.join(offlineDir, name);
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      }
      const text = await fetchJson(url);
      if (text === null) {
        return null;
      }
      if (cacheDir) {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(path.join(cacheDir, name), text);
      }
      return JSON.parse(text);
    },
  };
}

/**
 * Collect everything for one curated entry.
 * @param {object} entry - curated entry.
 * @param {{get: function}} source - response source.
 * @returns {Promise<{data: object|null, check: object}>} day data and check result.
 */
async function collect(entry, source) {
  const cid = entry.cid;
  let record = await source.get(`pubchem3d_${cid}.json`, `${CONFIG.pubchem}/${cid}/record/JSON?record_type=3d`);
  if (record === null) {
    record = await source.get(`pubchem2d_${cid}.json`, `${CONFIG.pubchem}/${cid}/record/JSON?record_type=2d`);
  }
  if (record === null) {
    return { data: null, check: { ok: false, excluded: false, errors: [`CID ${cid} does not resolve (no 3D or 2D record)`] } };
  }
  const props = await source.get(`props_${cid}.json`, `${CONFIG.pubchem}/${cid}/property/MolecularFormula,MolecularWeight,IUPACName/JSON`);
  const propRow = props && props.PropertyTable && props.PropertyTable.Properties ? props.PropertyTable.Properties[0] : null;
  if (!propRow) {
    return { data: null, check: { ok: false, excluded: false, errors: [`CID ${cid}: no properties`] } };
  }
  const wiki = await source.get(wikiCacheName(entry.wiki), `${CONFIG.wikiSummary}/${encodeURIComponent(entry.wiki.replace(/ /g, '_'))}`);

  const parsed = parsePubchemRecord(record);
  const check = checkMolecule({ atoms: parsed.atoms, formula: propRow.MolecularFormula, wiki });
  const data = {
    ...parsed,
    formula: propRow.MolecularFormula,
    weight: Number(propRow.MolecularWeight),
    iupac: propRow.IUPACName || '',
    story: wiki && typeof wiki.extract === 'string' ? wiki.extract.replace(/\s+/g, ' ').trim() : '',
  };
  return { data, check };
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {object} options.
 */
export function parseArgs(argv) {
  const options = { limit: Infinity, offlineDir: null, cacheDir: null, listFile: null, outDir: DEFAULT_DATA_DIR };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit') {
      options.limit = Number(argv[++i]);
    } else if (arg === '--offline') {
      options.offlineDir = path.resolve(argv[++i]);
    } else if (arg === '--cache') {
      options.cacheDir = path.resolve(argv[++i]);
    } else if (arg === '--list') {
      options.listFile = path.resolve(argv[++i]);
    } else if (arg === '--out') {
      options.outDir = path.resolve(argv[++i]);
    } else {
      throw new Error(`unknown option ${arg}`);
    }
  }
  if (!(options.limit > 0)) {
    throw new Error('--limit needs a positive number');
  }
  options.listFile = options.listFile || path.join(options.outDir, 'molecules.json');
  return options;
}

/**
 * Build all day files. Writes nothing if any check fails.
 * @param {object} options - see parseArgs.
 * @returns {Promise<{ok: boolean, errors: string[], count: number}>} result.
 */
export async function build(options) {
  const list = JSON.parse(fs.readFileSync(options.listFile, 'utf8'));
  const entries = list.slice(0, options.limit);
  const source = makeSource({ offlineDir: options.offlineDir, cacheDir: options.cacheDir });

  const errors = [];
  const seen = new Set();
  const good = [];
  for (const entry of entries) {
    const label = `${entry && entry.name} (CID ${entry && entry.cid})`;
    const entryProblems = checkEntry(entry);
    if (entryProblems.length === 0 && seen.has(entry.cid)) {
      entryProblems.push('duplicate cid');
    }
    if (entryProblems.length > 0) {
      errors.push(...entryProblems.map((problem) => `${label}: ${problem}`));
      continue;
    }
    seen.add(entry.cid);
    try {
      const { data, check } = await collect(entry, source);
      if (!check.ok) {
        errors.push(...check.errors.map((problem) => `${label}: ${problem}`));
      } else if (check.excluded) {
        console.warn(`excluded ${label}: more than ${CONFIG.maxHeavyAtoms} heavy atoms`);
      } else {
        const fitted = fitDayRecord(entry, data);
        if (fitted === null) {
          errors.push(`${label}: day file larger than ${CONFIG.maxDayFileBytes} bytes`);
        } else {
          good.push({ entry, text: fitted.text, bytes: fitted.bytes });
        }
      }
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors, count: 0 };
  }
  if (good.length === 0) {
    return { ok: false, errors: ['no molecule left to build'], count: 0 };
  }

  const schedule = assignDays(good, CONFIG.daysPerYear, CONFIG.seed);
  const daysDir = path.join(options.outDir, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  const safeSchedule = buildSafeSchedule(schedule, { seed: CONFIG.safeSeed, reuseDays: CONFIG.safeReuseDays, nearDays: CONFIG.safeNearDays,
    allow: (entry) => CONFIG.safeReplacementCategories.includes(entry.category)
      && !CONFIG.safeReplacementExclude.includes(entry.name) });
  const files = schedule.map((item, d) => {
    const date = monthDayOfLeapDay(d + 1);
    return { date, name: `${date}.json`, text: withDate(item.text, date) };
  });
  safeSchedule.forEach((item, d) => {
    const date = monthDayOfLeapDay(d + 1);
    files.push({ date, name: `${date}-safe.json`, text: withDate(item.text, date) });
  });
  const tooLarge = files.filter((file) => Buffer.byteLength(file.text, 'utf8') > CONFIG.maxDayFileBytes);
  if (tooLarge.length > 0) {
    return { ok: false, errors: tooLarge.map((file) => `${file.name}: day file larger than ${CONFIG.maxDayFileBytes} bytes`), count: 0 };
  }
  files.forEach((file) => {
    fs.writeFileSync(path.join(daysDir, file.name), file.text + '\n');
  });
  const index = { count: good.length, days: CONFIG.daysPerYear, built: new Date().toISOString().slice(0, 10) };
  fs.writeFileSync(path.join(options.outDir, 'index.json'), JSON.stringify(index) + '\n');
  return { ok: true, errors: [], count: good.length };
}

/**
 * Calendar date "MM-DD" of day N of the leap year CONFIG.leapYear (1 -> "01-01", 60 -> "02-29", 366 -> "12-31").
 * Cycle day N used to be the day-of-year file NNN.json; naming it by this date keeps every date's entry in a leap year.
 * @param {number} dayOfYear - 1..366.
 * @returns {string} "MM-DD".
 */
export function monthDayOfLeapDay(dayOfYear) {
  const date = new Date(Date.UTC(CONFIG.leapYear, 0, dayOfYear));
  return String(date.getUTCMonth() + 1).padStart(2, '0') + '-' + String(date.getUTCDate()).padStart(2, '0');
}

/**
 * Put the calendar date as the first field into a day record's JSON text.
 * @param {string} text - JSON text of a day record (an object).
 * @param {string} date - "MM-DD".
 * @returns {string} JSON text with "date" first.
 */
export function withDate(text, date) {
  return JSON.stringify({ date, ...JSON.parse(text) });
}

/**
 * Command-line entry point.
 * @returns {Promise<void>} sets process.exitCode.
 */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await build(options);
  if (!result.ok) {
    console.error(`BUILD FAILED (${result.errors.length} problem(s)):`);
    result.errors.forEach((message) => console.error(`  - ${message}`));
    process.exitCode = 1;
    return;
  }
  console.log(`built ${result.count} molecules into ${CONFIG.daysPerYear} day files and ${CONFIG.daysPerYear} family-safe day files in ${options.outDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
