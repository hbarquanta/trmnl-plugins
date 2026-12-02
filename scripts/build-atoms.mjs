#!/usr/bin/env node
// Build script for the TRMNL plugin "Atom of the Day" (run by hand or in CI, never at render time).
// Reads the curated element table (data/elements.json) and the verified anniversaries (data/anniversaries.json),
// assigns one element to each calendar date MM-DD (anniversary days first, then a seeded pool with spacing rules),
// fetches the Wikipedia intros (batched) and the Wikidata discovery dates, computes the periodic-trend series (PubChem
// values in elements.json) and the valence-orbital grid, and writes data/days/MM-DD.json (366 files, 02-29 included) plus data/index.json.
// Writes nothing if any check fails.
// Spec: docs/specs/atom-of-the-day.md (section 7 amends the draft).
//
// Usage: node scripts/build-atoms.mjs [--cache DIR] [--offline DIR] [--out DIR]
//   --cache DIR    save every fetched response to DIR (and reuse files already there)
//   --offline DIR  read responses only from DIR (no network)
//   --out DIR      data directory to read the curated files from and write days/ into
//                  (default plugins/atom-of-the-day/data)
//
// Requests: Wikipedia 1 per 20 elements (6), Wikidata 1; 1 request per second, descriptive User-Agent
// (CONFIG.userAgent). No NIST data: the NIST Atomic Spectra Database is copyrighted Standard Reference Data (spec 7.1).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  userAgent: 'trmnl-atom-build/1.0 (+https://github.com/hbarquanta/trmnl-plugins)',
  pauseMs: 1000, // milliseconds between two requests (sequential, polite)
  retries: 2, // extra attempts after HTTP 429 / 5xx
  retryWaitMs: 5000,
  elementCount: 118,
  seed: 'atom-of-the-day-v1', // seed string of the pool tie-break rank (mulberry32)
  appearancesPerYear: 3, // anniversary included
  gapDays: 60, // minimum cyclic distance between two appearances of one element
  gapDaysFallback: 30, // used only when no element fits at gapDays (the build reports it)
  hookMaxChars: 90,
  eventTextMaxChars: 90,
  storyMaxChars: 260, // characters; the ellipsis counts
  storyMaxSentences: 2,
  maxDayFileBytes: 6000,
  kinds: ['discovered', 'isolated', 'announced', 'recognised', 'named', 'culture'],
  confidences: ['high', 'medium'], // only these enter the schedule
  // Weekday check: a reading at these bodies must fall on this weekday (0 = Sunday ... 6 = Saturday).
  sessionWeekdays: { 'Academie des sciences': 1, 'Institut de France': 1, 'Royal Society': 4 },
  // Noble-gas cores exactly as PubChem publishes them (periodic table JSON, read 2026-12-01).
  cores: {
    He: '1s2',
    Ne: '[He]2s2 2p6',
    Ar: '[Ne]3s2 3p6',
    Kr: '[Ar]4s2 3d10 4p6',
    Xe: '[Kr]5s2 4d10 5p6',
    Rn: '[Xe]6s2 4f14 5d10 6p6',
  },
  // Trend panel: the property rotates by Z mod 3 (PubChem periodic-table values only; missing values left out).
  trend: [
    { key: 'ie_ev', label: 'First ionisation energy', unit: 'eV' },
    { key: 'en_pauling', label: 'Electronegativity (Pauling)', unit: '' },
    { key: 'radius_pm', label: 'Atomic radius', unit: 'pm' },
  ],
  // Valence-orbital grid.
  orbital: {
    size: 39, // cells per side; odd, so the middle row and column lie on z = 0 and x = 0 (nodal planes show as 0)
    levels: 16, // 4-bit shades 0..15
    gamma: 1 / 3, // shade = round(15 * (density / max)^gamma); nodes stay 0
    enclosed: 0.99, // half-width of the box = radius that holds this share of the radial probability
    bohrPm: 52.917721, // Bohr radius in pm (CODATA)
    alphabet: '0123456789abcdef',
  },
  wikiApi: 'https://en.wikipedia.org/w/api.php',
  wikiBatch: 20, // titles per MediaWiki request
  wikiPage: 'https://en.wikipedia.org/wiki',
  wikidataSparql: 'https://query.wikidata.org/sparql',
  wikidataEntity: 'https://www.wikidata.org/wiki',
  pubchemElement: 'https://pubchem.ncbi.nlm.nih.gov/element',
  ellipsis: String.fromCharCode(8230),
  // Words whose final "." does not end a sentence (same list as Molecule of the Day).
  abbreviations: ['e.g', 'i.e', 'etc', 'approx', 'ca', 'c', 'vs', 'cf', 'al', 'st', 'dr', 'mr', 'mrs', 'ms', 'no', 'nos',
    'fig', 'inc', 'ltd', 'co', 'corp', 'prof', 'sr', 'jr', 'u.s', 'u.k', 'vol', 'ed', 'mt', 'ft'],
};

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DATA_DIR = path.join(REPO_DIR, 'plugins', 'atom-of-the-day', 'data');
const require = createRequire(import.meta.url);
const transformModule = require(path.join(REPO_DIR, 'plugins', 'atom-of-the-day', 'src', 'transform.js'));

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // leap year
const L_LETTERS = 'spdfg';

// ---------------------------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------------------------

/**
 * All 366 dates of a leap year in order.
 * @returns {string[]} "01-01" .. "12-31", "02-29" included.
 */
export function allDates() {
  const dates = [];
  MONTH_DAYS.forEach((days, m) => {
    for (let d = 1; d <= days; d += 1) {
      dates.push(`${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  });
  return dates;
}

/**
 * Cyclic distance in days between two positions on the 366-day calendar.
 * @param {number} a - index 0..365.
 * @param {number} b - index 0..365.
 * @returns {number} days, 0..183.
 */
function cyclicDistance(a, b) {
  const raw = Math.abs(a - b);
  return Math.min(raw, 366 - raw);
}

/**
 * Weekday of a Gregorian date (proleptic, UTC).
 * @param {string} iso - "YYYY-MM-DD".
 * @returns {number} 0 = Sunday ... 6 = Saturday.
 */
export function weekdayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(2000, m - 1, d));
  date.setUTCFullYear(y);
  return date.getUTCDay();
}

// ---------------------------------------------------------------------------------------------
// Electron configuration (published strings only; nothing is computed from Aufbau except the anomaly check)
// ---------------------------------------------------------------------------------------------

/**
 * Parse a configuration string as PubChem publishes it, e.g. "[Ar]4s2 3d6" or "[Rn]7s2 5f14 6d8 (predicted)".
 * @param {string} text - configuration string.
 * @returns {{core: string|null, subshells: Array<{n: number, l: number, count: number}>, predicted: boolean}}
 *   core symbol (or null), subshells in the published order, predicted = "(predicted)" or "(calculated)" mark.
 * @throws {Error} on a token that is not a core or an "nlk" subshell.
 */
export function parseConfig(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('configuration missing');
  }
  const predicted = /\((predicted|calculated)\)/i.test(text);
  const body = text.replace(/\((predicted|calculated)\)/ig, '').trim();
  const match = /^(?:\[([A-Z][a-z]?)\])?\s*(.*)$/.exec(body);
  const core = match[1] || null;
  const subshells = [];
  match[2].split(/\s+/).filter((token) => token !== '').forEach((token) => {
    const part = /^([1-7])([spdf])(\d{1,2})$/.exec(token);
    if (!part) {
      throw new Error(`bad subshell "${token}" in "${text}"`);
    }
    subshells.push({ n: Number(part[1]), l: L_LETTERS.indexOf(part[2]), count: Number(part[3]) });
  });
  return { core, subshells, predicted };
}

/**
 * All occupied subshells of a configuration, the noble-gas core expanded from the published core strings.
 * @param {string} text - configuration string.
 * @param {object} [cores] - map core symbol -> configuration string (default CONFIG.cores).
 * @returns {Array<{n: number, l: number, count: number}>} subshells sorted by n, then l (IUPAC order).
 */
export function expandConfig(text, cores = CONFIG.cores) {
  const parsed = parseConfig(text);
  let all = [];
  if (parsed.core) {
    if (!cores[parsed.core]) {
      throw new Error(`unknown core [${parsed.core}]`);
    }
    all = expandConfig(cores[parsed.core], cores);
  }
  parsed.subshells.forEach((s) => {
    const same = all.find((t) => t.n === s.n && t.l === s.l);
    if (same) {
      same.count += s.count;
    } else {
      all.push({ ...s });
    }
  });
  return all.sort((a, b) => a.n - b.n || a.l - b.l);
}

/**
 * Electrons per shell (principal quantum number n = 1, 2, ...), summed from the published configuration.
 * @param {string} text - configuration string, e.g. "[Ar]4s2 3d6".
 * @param {object} [cores] - see expandConfig.
 * @returns {number[]} electrons in shell 1, 2, ... up to the highest occupied n (Fe: [2, 8, 14, 2]).
 */
export function shellsFromConfig(text, cores = CONFIG.cores) {
  const shells = [];
  expandConfig(text, cores).forEach((s) => {
    while (shells.length < s.n) {
      shells.push(0);
    }
    shells[s.n - 1] += s.count;
  });
  return shells;
}

/**
 * The published configuration reordered by n, then l (IUPAC/NIST style), core kept: "[Ar] 3d6 4s2".
 * @param {string} text - configuration string as published.
 * @returns {string} reordered configuration without the predicted mark.
 */
export function reorderConfig(text) {
  const parsed = parseConfig(text);
  const sorted = parsed.subshells.slice().sort((a, b) => a.n - b.n || a.l - b.l);
  const parts = sorted.map((s) => `${s.n}${L_LETTERS[s.l]}${s.count}`);
  return (parsed.core ? `[${parsed.core}] ` : '') + parts.join(' ');
}

/**
 * KaTeX source of a configuration: "[\mathrm{Ne}]\,3s^{2}\,3p^{6}".
 * @param {string} text - configuration string (any order; it is reordered by n, then l).
 * @returns {string} TeX.
 */
export function configTex(text) {
  const parsed = parseConfig(text);
  const sorted = parsed.subshells.slice().sort((a, b) => a.n - b.n || a.l - b.l);
  const parts = sorted.map((s) => `${s.n}${L_LETTERS[s.l]}^{${s.count}}`);
  if (parsed.core) {
    parts.unshift(`[\\mathrm{${parsed.core}}]`);
  }
  return parts.join('\\,');
}

/**
 * Madelung (n + l, then n) filling for Z electrons, used only to detect anomalous published configurations.
 * @param {number} z - electrons.
 * @returns {Array<{n: number, l: number, count: number}>} subshells sorted by n, then l.
 */
export function madelungConfig(z) {
  const order = [];
  for (let n = 1; n <= 8; n += 1) {
    for (let l = 0; l < Math.min(n, 4); l += 1) {
      order.push({ n, l });
    }
  }
  order.sort((a, b) => (a.n + a.l) - (b.n + b.l) || a.n - b.n);
  const out = [];
  let left = z;
  for (const s of order) {
    if (left <= 0) {
      break;
    }
    const count = Math.min(left, 2 * (2 * s.l + 1));
    out.push({ n: s.n, l: s.l, count });
    left -= count;
  }
  return out.sort((a, b) => a.n - b.n || a.l - b.l);
}

/**
 * Compare the published configuration with the Madelung filling.
 * @param {number} z - atomic number.
 * @param {string} text - published configuration.
 * @returns {{actual: string, expected: string}|null} the differing subshells ("3d5 4s1" vs "3d4 4s2"), or null.
 */
export function configAnomaly(z, text) {
  const actual = expandConfig(text);
  const expected = madelungConfig(z);
  const key = (s) => `${s.n}${L_LETTERS[s.l]}`;
  const a = new Map(actual.map((s) => [key(s), s]));
  const e = new Map(expected.map((s) => [key(s), s]));
  const differing = [...new Set([...a.keys(), ...e.keys()])].filter((k) => (a.get(k) || {}).count !== (e.get(k) || {}).count);
  if (differing.length === 0) {
    return null;
  }
  const sortKey = (k) => Number(k[0]) * 10 + L_LETTERS.indexOf(k[1]);
  differing.sort((x, y) => sortKey(x) - sortKey(y));
  const format = (map) => differing.filter((k) => map.has(k)).map((k) => `${k}${map.get(k).count}`).join(' ');
  return { actual: format(a), expected: format(e) };
}

/**
 * The valence subshell drawn as the orbital: the occupied subshell filled last in Madelung order
 * (largest n + l, then largest n), e.g. Fe 3d, Cu 3d, Na 3s, Gd 4f, La 5d.
 * @param {string} text - published configuration.
 * @returns {{n: number, l: number, count: number}} the subshell.
 */
export function valenceSubshell(text) {
  const all = expandConfig(text);
  return all.slice().sort((a, b) => (b.n + b.l) - (a.n + a.l) || b.n - a.n)[0];
}

// ---------------------------------------------------------------------------------------------
// Valence orbital (hydrogen-like, Slater Z_eff)
// ---------------------------------------------------------------------------------------------

/**
 * Slater group of a subshell: [1s] [2s2p] [3s3p] [3d] [4s4p] [4d] [4f] [5s5p] [5d] [5f] ...
 * @param {number} n - principal quantum number.
 * @param {number} l - angular momentum quantum number.
 * @returns {number} sortable group key (lower = further inside).
 */
function slaterGroup(n, l) {
  return l <= 1 ? n * 10 : n * 10 + l; // (n, s/p) share one group; nd and nf follow it
}

/**
 * Effective nuclear charge Z_eff = Z - S for one electron of subshell (n, l), from Slater's rules
 * (J. C. Slater, Phys. Rev. 36, 57 (1930)): same group 0.35 (1s: 0.30); for s/p electrons the shell n-1 gives 0.85
 * and deeper shells 1.00; for d/f electrons every group further inside gives 1.00. Dimensionless (units of e).
 * @param {string} config - published configuration.
 * @param {number} z - atomic number.
 * @param {number} n - principal quantum number of the electron.
 * @param {number} l - its angular momentum quantum number.
 * @returns {number} Z_eff, rounded to 2 decimals.
 */
export function slaterZeff(config, z, n, l) {
  const own = slaterGroup(n, l);
  let shielding = 0;
  expandConfig(config).forEach((s) => {
    const group = slaterGroup(s.n, s.l);
    const count = s.n === n && s.l === l ? s.count - 1 : s.count; // the electron itself does not shield
    if (group === own) {
      shielding += count * (n === 1 ? 0.30 : 0.35);
    } else if (group < own) {
      if (l >= 2 || s.n <= n - 2) {
        shielding += count * 1.00;
      } else {
        shielding += count * 0.85; // shell n - 1, for an s or p electron
      }
    }
    // groups further outside do not shield
  });
  return Math.round((z - shielding) * 100) / 100;
}

/**
 * Generalised Laguerre polynomial L_k^(a)(x) by recurrence.
 * @param {number} k - degree.
 * @param {number} a - parameter.
 * @param {number} x - argument.
 * @returns {number} value.
 */
function laguerre(k, a, x) {
  let previous = 1;
  if (k === 0) {
    return previous;
  }
  let current = 1 + a - x;
  for (let j = 1; j < k; j += 1) {
    const next = ((2 * j + 1 + a - x) * current - (j + a) * previous) / (j + 1);
    previous = current;
    current = next;
  }
  return current;
}

/**
 * Legendre polynomial P_l(x) by recurrence.
 * @param {number} l - degree.
 * @param {number} x - argument (cos theta).
 * @returns {number} value.
 */
function legendre(l, x) {
  let previous = 1;
  if (l === 0) {
    return previous;
  }
  let current = x;
  for (let k = 1; k < l; k += 1) {
    const next = ((2 * k + 1) * x * current - k * previous) / (k + 1);
    previous = current;
    current = next;
  }
  return current;
}

/**
 * Unnormalised hydrogen-like radial function R_nl(r) (r in bohr).
 * @param {number} n - principal quantum number.
 * @param {number} l - angular momentum quantum number.
 * @param {number} zeff - effective charge.
 * @param {number} r - radius in bohr.
 * @returns {number} R (arbitrary scale).
 */
function radial(n, l, zeff, r) {
  const rho = (2 * zeff * r) / n;
  return rho ** l * Math.exp(-rho / 2) * laguerre(n - l - 1, 2 * l + 1, rho);
}

/**
 * Cross-section of the hydrogen-like density |psi_nl0|^2 in the x-z plane (z up), as shaded cells.
 * psi_nl0 = R_nl(r) P_l(cos theta) with rho = 2 Z_eff r / n (r in bohr); the box half-width is the radius that
 * holds CONFIG.orbital.enclosed of the radial probability. Shade = round(15 (density / max)^gamma); nodal surfaces
 * (psi = 0) come out as shade 0.
 * @param {number} n - principal quantum number (1..7).
 * @param {number} l - angular momentum quantum number (0..3), l < n.
 * @param {number} zeff - effective nuclear charge (> 0).
 * @param {number} [size] - cells per side (default CONFIG.orbital.size, at most 40).
 * @returns {{size: number, extent_pm: number, rows: string[]}} rows top (+z) to bottom, one base-16 character per
 *   cell from left (-x) to right; extent_pm = half-width of the box in pm.
 */
export function orbitalGrid(n, l, zeff, size = CONFIG.orbital.size) {
  if (!(Number.isInteger(n) && Number.isInteger(l) && n >= 1 && l >= 0 && l < n && zeff > 0 && size >= 2 && size <= 40)) {
    throw new Error(`orbitalGrid: bad arguments n=${n} l=${l} zeff=${zeff} size=${size}`);
  }
  // Radius enclosing the wanted share of r^2 R^2 (trapezoid rule on a fine grid).
  const rMax = (n * n * 12) / zeff;
  const steps = 6000;
  const dr = rMax / steps;
  const cumulative = [0];
  let total = 0;
  for (let i = 1; i <= steps; i += 1) {
    const r0 = (i - 1) * dr;
    const r1 = i * dr;
    total += 0.5 * dr * ((r0 * radial(n, l, zeff, r0)) ** 2 + (r1 * radial(n, l, zeff, r1)) ** 2);
    cumulative.push(total);
  }
  let half = rMax;
  for (let i = 0; i <= steps; i += 1) {
    if (cumulative[i] >= CONFIG.orbital.enclosed * total) {
      half = i * dr;
      break;
    }
  }
  const cell = (2 * half) / size;
  const density = [];
  let max = 0;
  for (let row = 0; row < size; row += 1) {
    const zc = half - (row + 0.5) * cell;
    const line = [];
    for (let col = 0; col < size; col += 1) {
      const xc = -half + (col + 0.5) * cell;
      const r = Math.hypot(xc, zc);
      const psi = radial(n, l, zeff, r) * legendre(l, r === 0 ? 1 : zc / r);
      const value = psi * psi;
      max = Math.max(max, value);
      line.push(value);
    }
    density.push(line);
  }
  const top = CONFIG.orbital.levels - 1;
  const rows = density.map((line) => line.map((value) => {
    const shade = max > 0 ? Math.round(top * (value / max) ** CONFIG.orbital.gamma) : 0;
    return CONFIG.orbital.alphabet[Math.min(top, Math.max(0, shade))];
  }).join(''));
  return { size, extent_pm: Math.round(half * CONFIG.orbital.bohrPm), rows };
}

// ---------------------------------------------------------------------------------------------
// Story
// ---------------------------------------------------------------------------------------------

/**
 * Split text into sentences: ".", "!" or "?" followed by a space and a capital letter or digit, unless the word
 * before the dot is an abbreviation or a single-letter initial (Molecule's rule, except that a single digit such as
 * "atomic number 6." ends a sentence).
 * @param {string} text - collapsed text.
 * @returns {string[]} sentences, punctuation kept.
 */
export function splitSentences(text) {
  const sentences = [];
  const boundary = /([.!?])\s+(?=[A-Z0-9])/g;
  let start = 0;
  let match = boundary.exec(text);
  while (match !== null) {
    const candidate = text.slice(start, match.index + 1);
    const lastWord = candidate.split(' ').pop().replace(/\.$/, '').toLowerCase();
    const abbreviation = candidate.endsWith('.') && (/^[a-z]$/.test(lastWord) || CONFIG.abbreviations.includes(lastWord));
    if (!abbreviation) {
      sentences.push(candidate);
      start = match.index + match[0].length;
    }
    match = boundary.exec(text);
  }
  const rest = text.slice(start);
  if (rest !== '') {
    sentences.push(rest);
  }
  return sentences;
}

/**
 * The story from a Wikipedia intro: whitespace collapsed, empty parentheses (left by stripped pronunciations)
 * removed, the leading "X is a chemical element; it has symbol X and atomic number N." sentences dropped (the
 * screen shows symbol and Z already), then the first CONFIG.storyMaxSentences sentences that fit `limit`
 * (Molecule's cut): whole sentences if they fit, else the first sentence cut at a space plus an ellipsis.
 * @param {string} text - plain-text intro.
 * @param {number} [limit] - maximum characters, the ellipsis counted (default CONFIG.storyMaxChars).
 * @returns {string} story, at most `limit` characters; "" for empty input.
 */
export function cutStory(text, limit = CONFIG.storyMaxChars) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\s*[;,]?\s*\)/g, '')
    .replace(/\(\s*[;,]\s*/g, '(')
    .trim();
  let sentences = splitSentences(clean);
  while (sentences.length > 1 && /\bsymbol\b/i.test(sentences[0]) && /(chemical element|atomic number|element number)/i.test(sentences[0])) {
    sentences = sentences.slice(1);
  }
  sentences = sentences.slice(0, CONFIG.storyMaxSentences);
  let kept = '';
  for (const sentence of sentences) {
    const joined = kept === '' ? sentence : `${kept} ${sentence}`;
    if ([...joined].length > limit) {
      break;
    }
    kept = joined;
  }
  if (kept !== '') {
    return kept;
  }
  const first = sentences[0] || '';
  if ([...first].length <= limit) {
    return first;
  }
  let head = [...first].slice(0, limit - 1).join('');
  if (first[head.length] !== ' ' && head.includes(' ')) {
    head = head.slice(0, head.lastIndexOf(' '));
  }
  return head.replace(/[\s.,;:!?\-–—]+$/, '') + CONFIG.ellipsis;
}

// ---------------------------------------------------------------------------------------------
// Element and event checks
// ---------------------------------------------------------------------------------------------

/**
 * Check one element record of data/elements.json.
 * @param {object} el - { z, symbol, name, wiki, wikidata, mass, config_pubchem, config, predicted, shells, block,
 *   group, period, group_block, state, melt_c, boil_c, density, en_pauling, ie_ev, radius_pm, year_discovered, discoverers,
 *   hook }.
 * @returns {string[]} problems (empty when the record is good).
 */
export function validateElement(el) {
  if (typeof el !== 'object' || el === null || Array.isArray(el)) {
    return ['element is not an object'];
  }
  const problems = [];
  if (!Number.isInteger(el.z) || el.z < 1 || el.z > CONFIG.elementCount) {
    problems.push(`z ${el.z} is not 1..${CONFIG.elementCount}`);
  }
  if (typeof el.symbol !== 'string' || !/^[A-Z][a-z]{0,2}$/.test(el.symbol)) {
    problems.push(`symbol "${el.symbol}" is not a chemical symbol`);
  }
  ['name', 'wiki', 'mass', 'config_pubchem', 'group_block', 'hook'].forEach((key) => {
    if (typeof el[key] !== 'string' || el[key].trim() === '') {
      problems.push(`${key} missing or empty`);
    }
  });
  if (typeof el.hook === 'string' && [...el.hook].length > CONFIG.hookMaxChars) {
    problems.push(`hook has ${[...el.hook].length} characters (max ${CONFIG.hookMaxChars})`);
  }
  if (!['s', 'p', 'd', 'f'].includes(el.block)) {
    problems.push(`block "${el.block}" is not s, p, d or f`);
  }
  if (!Number.isInteger(el.period) || el.period < 1 || el.period > 7) {
    problems.push(`period ${el.period} is not 1..7`);
  }
  if (!(el.group === null || (Number.isInteger(el.group) && el.group >= 1 && el.group <= 18))) {
    problems.push(`group ${el.group} is not 1..18 or null`);
  }
  if (typeof el.config_pubchem === 'string') {
    try {
      const shells = shellsFromConfig(el.config_pubchem);
      const sum = shells.reduce((a, b) => a + b, 0);
      if (sum !== el.z) {
        problems.push(`shells sum to ${sum}, not Z = ${el.z}`);
      }
      if (JSON.stringify(shells) !== JSON.stringify(el.shells)) {
        problems.push(`shells ${JSON.stringify(el.shells)} differ from the configuration (${JSON.stringify(shells)})`);
      }
      if (el.config !== reorderConfig(el.config_pubchem)) {
        problems.push(`config "${el.config}" is not the reordered PubChem string`);
      }
      if (Boolean(el.predicted) !== parseConfig(el.config_pubchem).predicted) {
        problems.push('predicted flag does not match the configuration string');
      }
    } catch (error) {
      problems.push(`configuration: ${error.message}`);
    }
  }
  ['melt_c', 'boil_c', 'density', 'en_pauling', 'ie_ev', 'radius_pm'].forEach((key) => {
    if (!(key in el)) {
      problems.push(`${key} missing (null when PubChem has no value)`);
    } else if (el[key] !== null && typeof el[key] !== 'number' && typeof el[key] !== 'string') {
      problems.push(`${key} must be a number, a string or null`);
    }
  });
  if (!Array.isArray(el.discoverers)) {
    problems.push('discoverers must be an array');
  }
  return problems;
}

/**
 * Check one anniversary row.
 * @param {object} ev - { z, symbol, date "YYYY-MM-DD", kind, who, text, source, quote, confidence, venue? }.
 * @returns {string[]} problems.
 */
export function validateEvent(ev) {
  const problems = [];
  if (!ev || typeof ev !== 'object') {
    return ['event is not an object'];
  }
  if (!Number.isInteger(ev.z) || ev.z < 1 || ev.z > CONFIG.elementCount) {
    problems.push(`z ${ev.z} is not 1..${CONFIG.elementCount}`);
  }
  if (typeof ev.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(ev.date) || !allDates().includes(ev.date.slice(5))) {
    problems.push(`date "${ev.date}" is not YYYY-MM-DD`);
  }
  if (!CONFIG.kinds.includes(ev.kind)) {
    problems.push(`kind "${ev.kind}" is not one of ${CONFIG.kinds.join(', ')}`);
  }
  if (typeof ev.text !== 'string' || ev.text.trim() === '' || [...ev.text].length > CONFIG.eventTextMaxChars) {
    problems.push(`text missing or longer than ${CONFIG.eventTextMaxChars} characters`);
  }
  if (typeof ev.who !== 'string' || ev.who.trim() === '') {
    problems.push('who missing');
  }
  if (typeof ev.source !== 'string' || !/^https?:\/\/\S+$/.test(ev.source)) {
    problems.push('source is not an http(s) URL');
  }
  if (typeof ev.quote !== 'string' || ev.quote.trim() === '') {
    problems.push('quote missing');
  }
  return problems;
}

/**
 * Weekday warnings: a reading at a body listed in CONFIG.sessionWeekdays must fall on its session weekday.
 * @param {object[]} events - anniversary rows (field `venue` names the body).
 * @returns {string[]} warnings naming the row.
 */
export function weekdayWarnings(events) {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const warnings = [];
  events.forEach((ev) => {
    const wanted = CONFIG.sessionWeekdays[ev.venue];
    if (wanted === undefined) {
      return;
    }
    const actual = weekdayOf(ev.date);
    if (actual !== wanted) {
      warnings.push(`${ev.symbol} ${ev.date} (${ev.kind}, ${ev.venue}): falls on a ${names[actual]}, sessions were on ${names[wanted]}s`);
    }
  });
  return warnings;
}

// ---------------------------------------------------------------------------------------------
// Assignment (spec 2.3 and 2.4)
// ---------------------------------------------------------------------------------------------

/**
 * 32-bit hash of a string (xmur3), used to seed mulberry32.
 * @param {string} text - seed string.
 * @returns {number} unsigned 32-bit integer.
 */
function hashString(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * mulberry32 pseudo-random generator.
 * @param {number} seed - unsigned 32-bit seed.
 * @returns {function(): number} generator of floats in [0, 1).
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seeded rank of the atomic numbers (Fisher-Yates shuffle with mulberry32).
 * @param {number[]} zs - atomic numbers.
 * @param {string} seed - seed string.
 * @returns {Map<number, number>} z -> rank (0 = first in ties).
 */
export function seededRank(zs, seed) {
  const random = mulberry32(hashString(seed));
  const order = zs.slice().sort((a, b) => a - b);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return new Map(order.map((z, i) => [z, i]));
}

/**
 * Rank of one candidate event (lower = better): scientific before culture, earliest event date, higher confidence.
 * @param {object} a - event.
 * @param {object} b - event.
 * @returns {number} comparison result.
 */
function compareCandidates(a, b) {
  const culture = (ev) => (ev.kind === 'culture' ? 1 : 0);
  const confidence = (ev) => (ev.confidence === 'high' ? 0 : 1);
  return culture(a) - culture(b) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || confidence(a) - confidence(b);
}

/**
 * Assign one element to each of the 366 calendar dates.
 * Anniversaries (spec 2.3): events with confidence high or medium; elements in order of fewest candidates, then
 * lower Z, each taking its best-ranked candidate whose day is free. Pool (spec 2.4): every element appears
 * CONFIG.appearancesPerYear times (anniversary included); the spare pool days give one more copy to the lowest-Z
 * elements without an anniversary; days are filled in calendar order with the element that has the most copies left
 * (ties by seeded rank), keeping a cyclic gap of at least `gapDays` to every other appearance of the same element and,
 * softly, a different group_block from the day before. Fallbacks: drop the variety rule, then gap `gapDaysFallback`.
 * @param {object[]} events - anniversary rows { z, date, kind, confidence, ... }.
 * @param {Array<{z: number, group_block?: string}>} elements - the elements to schedule.
 * @param {{seed?: string, gapDays?: number, gapDaysFallback?: number, appearances?: number}} [options] - knobs
 *   (defaults from CONFIG).
 * @returns {{days: Array<{mmdd: string, z: number, event: object|null}>, losers: Array<{z: number, mmdd: string,
 *   date: string, winner: number}>, fallbacks: string[], counts: object}} days in calendar order.
 * @throws {Error} when the pool cannot be filled even with the fallback gap.
 */
export function assignDays(events, elements, options = {}) {
  const seed = options.seed || CONFIG.seed;
  const gapDays = options.gapDays || CONFIG.gapDays;
  const gapFallback = options.gapDaysFallback || CONFIG.gapDaysFallback;
  const appearances = options.appearances || CONFIG.appearancesPerYear;
  const dates = allDates();
  const zs = elements.map((el) => el.z);
  const blockOf = new Map(elements.map((el) => [el.z, el.group_block || '']));

  // Anniversaries.
  const candidates = new Map();
  (events || []).forEach((ev) => {
    if (!CONFIG.confidences.includes(ev.confidence) || !CONFIG.kinds.includes(ev.kind) || !blockOf.has(ev.z)) {
      return;
    }
    if (!candidates.has(ev.z)) {
      candidates.set(ev.z, []);
    }
    candidates.get(ev.z).push(ev);
  });
  const order = [...candidates.keys()].sort((a, b) => candidates.get(a).length - candidates.get(b).length || a - b);
  const taken = new Map(); // mmdd -> { z, event }
  const losers = [];
  order.forEach((z) => {
    const ranked = candidates.get(z).slice().sort(compareCandidates);
    const free = ranked.find((ev) => !taken.has(ev.date.slice(5)));
    ranked.forEach((ev) => {
      const mmdd = ev.date.slice(5);
      if (taken.has(mmdd) && (!free || compareCandidates(ev, free) < 0)) {
        losers.push({ z, mmdd, date: ev.date, winner: taken.get(mmdd).z });
      }
    });
    if (free) {
      taken.set(free.date.slice(5), { z, event: free });
    }
  });

  // Pool copies.
  const withAnniversary = new Set([...taken.values()].map((t) => t.z));
  const copies = new Map(zs.map((z) => [z, withAnniversary.has(z) ? appearances - 1 : appearances]));
  const poolDays = dates.length - taken.size;
  let spare = poolDays - [...copies.values()].reduce((a, b) => a + b, 0);
  const extra = zs.filter((z) => !withAnniversary.has(z)).sort((a, b) => a - b);
  for (let i = 0; spare > 0 && i < extra.length; i += 1, spare -= 1) {
    copies.set(extra[i], copies.get(extra[i]) + 1);
  }
  if (spare !== 0) {
    throw new Error(`pool copies (${poolDays - spare}) do not match the ${poolDays} pool days`);
  }

  // Fill in calendar order.
  const rank = seededRank(zs, seed);
  const placed = new Map(zs.map((z) => [z, []])); // z -> day indices
  taken.forEach((t, mmdd) => placed.get(t.z).push(dates.indexOf(mmdd)));
  const result = new Array(dates.length).fill(null);
  taken.forEach((t, mmdd) => {
    result[dates.indexOf(mmdd)] = { mmdd, z: t.z, event: t.event };
  });
  const fallbacks = [];
  for (let i = 0; i < dates.length; i += 1) {
    if (result[i]) {
      continue;
    }
    const previous = result[(i + dates.length - 1) % dates.length];
    const fits = (z, gap, variety) => copies.get(z) > 0
      && placed.get(z).every((j) => cyclicDistance(i, j) >= gap)
      && (!variety || !previous || blockOf.get(previous.z) !== blockOf.get(z));
    // Deadline: the last day of the element's current free window (next appearance, cyclic, minus the gap).
    const deadline = (z, gap) => {
      const ahead = placed.get(z).map((j) => (j > i ? j : j + dates.length));
      return (ahead.length > 0 ? Math.min(...ahead) : i + dates.length + gap) - gap;
    };
    const pick = (gap, variety) => zs.filter((z) => fits(z, gap, variety))
      .sort((a, b) => copies.get(b) - copies.get(a) || deadline(a, gap) - deadline(b, gap) || rank.get(a) - rank.get(b))[0];
    let z = pick(gapDays, true);
    if (z === undefined) {
      z = pick(gapDays, false);
      if (z !== undefined) {
        fallbacks.push(`${dates[i]}: variety rule dropped`);
      }
    }
    if (z === undefined) {
      z = pick(gapFallback, false);
      if (z !== undefined) {
        fallbacks.push(`${dates[i]}: gap lowered to ${gapFallback} days`);
      }
    }
    if (z === undefined) {
      throw new Error(`no element fits the pool day ${dates[i]} (gap ${gapFallback})`);
    }
    copies.set(z, copies.get(z) - 1);
    placed.get(z).push(i);
    result[i] = { mmdd: dates[i], z, event: null };
  }
  const left = [...copies.entries()].filter(([, c]) => c !== 0);
  if (left.length > 0) {
    throw new Error(`copies left after the pool: ${left.map(([z, c]) => `${z}:${c}`).join(', ')}`);
  }
  return {
    days: result,
    losers,
    fallbacks,
    counts: { anniversary_days: taken.size, pool_days: poolDays, elements: zs.length },
  };
}

// ---------------------------------------------------------------------------------------------
// Periodic trend
// ---------------------------------------------------------------------------------------------

/**
 * The trend property of an element: CONFIG.trend[z mod 3], or the next one in that list the element has a value for.
 * @param {{z: number}} el - element record (values under the CONFIG.trend keys).
 * @returns {object} one of CONFIG.trend (the first by z mod 3 when the element has none of the values).
 */
export function trendProperty(el) {
  const n = CONFIG.trend.length;
  for (let k = 0; k < n; k += 1) {
    const property = CONFIG.trend[(el.z + k) % n];
    if (Number.isFinite(parseFloat(el[property.key]))) {
      return property;
    }
  }
  return CONFIG.trend[el.z % n];
}

/**
 * Trend series of one property across all elements, scaled to a 1000 x 1000 box.
 * x = (Z - 1) / (maxZ - 1) * 1000, y = (value - min) / (max - min) * 1000 (y up; the markup flips it); elements without
 * a value are left out.
 * @param {object[]} elements - element records.
 * @param {{key: string, label: string, unit: string}} property - one of CONFIG.trend.
 * @returns {{key: string, label: string, unit: string, min: number, max: number, points: Array<[number, number]>,
 *   byZ: Map<number, [number, number]>}} series; min and max in the property's unit.
 */
export function trendSeries(elements, property) {
  const maxZ = Math.max(...elements.map((el) => el.z));
  const values = elements.map((el) => [el.z, parseFloat(el[property.key])]).filter(([, v]) => Number.isFinite(v))
    .sort((a, b) => a[0] - b[0]);
  const min = Math.min(...values.map(([, v]) => v));
  const max = Math.max(...values.map(([, v]) => v));
  const byZ = new Map(values.map(([z, v]) => [z, [Math.round(((z - 1) / (maxZ - 1)) * 1000),
    Math.round(((v - min) / (max - min)) * 1000)]]));
  return { key: property.key, label: property.label, unit: property.unit, min, max, points: [...byZ.values()], byZ };
}

/**
 * The day file's trend block for one element.
 * @param {object} el - element record.
 * @param {object[]} elements - all element records.
 * @returns {{key: string, label: string, unit: string, min: number, max: number, points: Array<[number, number]>,
 *   mark: [number, number]|null, value: string|null}} mark and value are null when the element has no value.
 */
export function trendFor(el, elements) {
  const property = trendProperty(el);
  const series = trendSeries(elements, property);
  const mark = series.byZ.get(el.z) || null;
  return {
    key: series.key, label: series.label, unit: series.unit, min: series.min, max: series.max, points: series.points,
    mark, value: mark ? String(el[property.key]) : null,
  };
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
 * Source of responses: network (with an optional cache directory) or a cache directory only (offline).
 * @param {{offlineDir?: string|null, cacheDir?: string|null}} options - modes.
 * @returns {{get: function(string, string, object=): Promise<string|null>}} get(name, url) -> body text or null
 *   (404, or missing offline).
 */
export function makeSource({ offlineDir, cacheDir }) {
  let lastRequest = 0;
  async function fetchText(url, headers) {
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const wait = lastRequest + CONFIG.pauseMs - Date.now();
      if (wait > 0) {
        await sleep(wait);
      }
      lastRequest = Date.now();
      const response = await fetch(url, { headers: { 'User-Agent': CONFIG.userAgent, ...headers } });
      if (response.status === 404) {
        return null;
      }
      if (response.ok) {
        return response.text();
      }
      if (!(response.status === 429 || response.status >= 500) || attempt === CONFIG.retries) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      await sleep(CONFIG.retryWaitMs);
    }
    return null;
  }
  return {
    async get(name, url, headers = {}) {
      const dir = offlineDir || cacheDir;
      const file = dir ? path.join(dir, name) : null;
      if (file && fs.existsSync(file)) {
        return fs.readFileSync(file, 'utf8');
      }
      if (offlineDir) {
        return null;
      }
      const text = await fetchText(url, headers);
      if (text !== null && cacheDir) {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(file, text);
      }
      return text;
    },
  };
}

/**
 * MediaWiki API URL for the plain-text intros of up to 20 titles (with the disambiguation page property).
 * @param {string[]} titles - Wikipedia titles.
 * @returns {string} URL.
 */
export function wikiIntroUrl(titles) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', prop: 'extracts|pageprops', exintro: '1', explaintext: '1',
    exlimit: String(CONFIG.wikiBatch), ppprop: 'disambiguation', redirects: '1', titles: titles.join('|'),
  });
  return `${CONFIG.wikiApi}?${params.toString()}`;
}

const WIKIDATA_QUERY = `SELECT ?z ?sym ?label ?t ?prec WHERE {
  ?el wdt:P31 wd:Q11344; wdt:P1086 ?z; wdt:P246 ?sym.
  ?el rdfs:label ?label. FILTER(LANG(?label) = "en")
  OPTIONAL { ?el p:P575/psv:P575 [ wikibase:timeValue ?t; wikibase:timePrecision ?prec ]. }
  FILTER(?z <= 118)
} ORDER BY ?z`;

// ---------------------------------------------------------------------------------------------
// Day files
// ---------------------------------------------------------------------------------------------

/**
 * The day file of one calendar date.
 * @param {string} mmdd - "MM-DD".
 * @param {object} el - element record (data/elements.json).
 * @param {object|null} event - the anniversary shown on this date, or null.
 * @param {{story: string, trend: object}} extra - the story and the trend block (trendFor).
 * @returns {object} day file (spec section 4 plus trend and orbital).
 */
export function buildDay(mmdd, el, event, extra) {
  const valence = valenceSubshell(el.config_pubchem);
  const zeff = slaterZeff(el.config_pubchem, el.z, valence.n, valence.l);
  const grid = orbitalGrid(valence.n, valence.l, zeff);
  const anomaly = configAnomaly(el.z, el.config_pubchem);
  return {
    mmdd,
    z: el.z,
    symbol: el.symbol,
    name: el.name,
    mass: el.mass,
    block: el.block,
    period: el.period,
    group: el.group,
    group_block: el.group_block,
    config: el.config,
    config_tex: configTex(el.config_pubchem),
    predicted: el.predicted,
    anomaly,
    shells: el.shells,
    state: el.state,
    melt_c: el.melt_c,
    boil_c: el.boil_c,
    density: el.density,
    en_pauling: el.en_pauling,
    ie_ev: el.ie_ev,
    year_discovered: el.year_discovered,
    discoverers: el.discoverers,
    hook: el.hook,
    story: extra.story,
    anniversary: event ? {
      year: event.kind === 'culture' ? null : Number(event.date.slice(0, 4)),
      kind: event.kind,
      text: event.text,
      who: event.who,
      source: event.source,
    } : null,
    trend: extra.trend,
    orbital: {
      n: valence.n,
      l: valence.l,
      label: `${valence.n}${L_LETTERS[valence.l]}`,
      zeff,
      size: grid.size,
      extent_pm: grid.extent_pm,
      rows: grid.rows,
    },
    source: {
      pubchem: `${CONFIG.pubchemElement}/${el.z}`,
      wikidata: el.wikidata ? `${CONFIG.wikidataEntity}/${el.wikidata}` : null,
      wiki: `${CONFIG.wikiPage}/${encodeURIComponent(el.wiki.replace(/ /g, '_'))}`,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {{cacheDir: string|null, offlineDir: string|null, outDir: string}} options.
 */
export function parseArgs(argv) {
  const options = { cacheDir: null, offlineDir: null, outDir: DEFAULT_DATA_DIR };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--cache') {
      options.cacheDir = path.resolve(argv[++i]);
    } else if (arg === '--offline') {
      options.offlineDir = path.resolve(argv[++i]);
    } else if (arg === '--out') {
      options.outDir = path.resolve(argv[++i]);
    } else {
      throw new Error(`unknown option ${arg}`);
    }
  }
  return options;
}

/**
 * Load KaTeX (project devDependency, or KATEX_PATH).
 * @returns {object|null} katex module or null.
 */
function loadKatex() {
  for (const candidate of ['katex', process.env.KATEX_PATH].filter(Boolean)) {
    try {
      const loaded = require(candidate);
      const katex = typeof loaded.renderToString === 'function' ? loaded : loaded.default;
      if (katex && typeof katex.renderToString === 'function') {
        return katex;
      }
    } catch (error) {
      // next candidate
    }
  }
  return null;
}

/**
 * Run the whole build. Writes nothing if any check fails.
 * @param {{cacheDir: string|null, offlineDir: string|null, outDir: string}} options - see parseArgs.
 * @returns {Promise<{ok: boolean, errors: string[], warnings: string[], report: string[]}>} result.
 */
export async function build(options) {
  const errors = [];
  const warnings = [];
  const report = [];
  const elements = JSON.parse(fs.readFileSync(path.join(options.outDir, 'elements.json'), 'utf8'));
  const events = JSON.parse(fs.readFileSync(path.join(options.outDir, 'anniversaries.json'), 'utf8'));

  // Static checks.
  if (!Array.isArray(elements) || elements.length !== CONFIG.elementCount) {
    errors.push(`elements.json must list ${CONFIG.elementCount} elements`);
  }
  const byZ = new Map(elements.map((el) => [el.z, el]));
  for (let z = 1; z <= CONFIG.elementCount; z += 1) {
    if (!byZ.has(z)) {
      errors.push(`element Z = ${z} missing`);
    }
  }
  elements.forEach((el) => validateElement(el).forEach((p) => errors.push(`${el.symbol || el.z}: ${p}`)));
  Object.entries(CONFIG.cores).forEach(([symbol, config]) => {
    const el = elements.find((e) => e.symbol === symbol);
    if (!el || el.config_pubchem !== config) {
      errors.push(`core [${symbol}] in CONFIG differs from the element table`);
    }
  });
  const katex = loadKatex();
  elements.forEach((el) => {
    if (!katex) {
      return;
    }
    try {
      katex.renderToString(configTex(el.config_pubchem), { throwOnError: true, displayMode: false });
    } catch (error) {
      errors.push(`${el.symbol}: config_tex does not render: ${String(error.message).split('\n')[0]}`);
    }
  });
  if (!katex) {
    errors.push('KaTeX not found (npm install, or set KATEX_PATH): config_tex not checked');
  }
  events.forEach((ev, i) => validateEvent(ev).forEach((p) => errors.push(`anniversary #${i} ${ev.symbol} ${ev.date}: ${p}`)));
  events.forEach((ev) => {
    const el = byZ.get(ev.z);
    if (el && el.symbol !== ev.symbol) {
      errors.push(`anniversary ${ev.date}: symbol ${ev.symbol} does not match Z = ${ev.z}`);
    }
  });
  warnings.push(...weekdayWarnings(events));
  if (errors.length > 0) {
    return { ok: false, errors, warnings, report };
  }

  // Assignment.
  const plan = assignDays(events, elements);
  const counts = new Map();
  plan.days.forEach((d) => counts.set(d.z, (counts.get(d.z) || 0) + 1));
  const symbolOf = (z) => byZ.get(z).symbol;
  report.push(`anniversary days: ${plan.counts.anniversary_days}, pool days: ${plan.counts.pool_days}`);
  plan.days.filter((d) => d.event).forEach((d) => report.push(`  ${d.mmdd} ${symbolOf(d.z)} (${d.event.date}, ${d.event.kind})`));
  if (plan.losers.length > 0) {
    report.push('losers (element, day lost, winner):');
    plan.losers.forEach((l) => report.push(`  ${symbolOf(l.z)} lost ${l.mmdd} (${l.date}) to ${symbolOf(l.winner)}`));
  }
  const noAnniversary = [...new Set(events.filter((e) => CONFIG.confidences.includes(e.confidence)).map((e) => e.z))]
    .filter((z) => !plan.days.some((d) => d.event && d.z === z));
  if (noAnniversary.length > 0) {
    report.push(`elements that lost every anniversary: ${noAnniversary.map(symbolOf).join(', ')}`);
  }
  plan.fallbacks.forEach((f) => warnings.push(`pool: ${f}`));
  report.push(`appearances per element: ${[...new Set(counts.values())].sort().join(', ')} (min ${Math.min(...counts.values())})`);

  // Fetch: Wikidata (check), Wikipedia intros.
  const source = makeSource(options);
  const wd = await source.get('wikidata_p575.json', `${CONFIG.wikidataSparql}?query=${encodeURIComponent(WIKIDATA_QUERY)}`,
    { Accept: 'application/sparql-results+json' });
  if (wd === null) {
    errors.push('Wikidata answer missing');
  } else {
    const rows = JSON.parse(wd).results.bindings;
    elements.forEach((el) => {
      const mine = rows.filter((r) => Number(r.z.value) === el.z);
      if (mine.length === 0 || mine[0].sym.value !== el.symbol || mine[0].label.value.toLowerCase() !== el.name.toLowerCase()) {
        errors.push(`${el.symbol}: Z, symbol or name differ from Wikidata`);
      }
      mine.filter((r) => r.t && r.prec && Number(r.prec.value) >= 11).forEach((r) => {
        const date = r.t.value.slice(0, 10);
        if (!events.some((ev) => ev.z === el.z && ev.date === date)) {
          warnings.push(`${el.symbol}: Wikidata P575 day-precision date ${date} is not among the curated events`);
        }
      });
    });
  }
  const stories = new Map();
  const sorted = elements.slice().sort((a, b) => a.z - b.z);
  for (let i = 0; i < sorted.length; i += CONFIG.wikiBatch) {
    const chunk = sorted.slice(i, i + CONFIG.wikiBatch);
    const name = `wiki_intro_${String(chunk[0].z).padStart(3, '0')}-${String(chunk[chunk.length - 1].z).padStart(3, '0')}.json`;
    const text = await source.get(name, wikiIntroUrl(chunk.map((el) => el.wiki)));
    const pages = text ? JSON.parse(text).query.pages : [];
    const redirects = text ? (JSON.parse(text).query.redirects || []) : [];
    chunk.forEach((el) => {
      const target = (redirects.find((r) => r.from === el.wiki) || {}).to || el.wiki;
      const page = pages.find((p) => p.title === target);
      if (!page || page.missing || !page.extract) {
        errors.push(`${el.symbol}: Wikipedia page "${el.wiki}" missing`);
      } else if (page.pageprops && 'disambiguation' in page.pageprops) {
        errors.push(`${el.symbol}: Wikipedia page "${el.wiki}" is a disambiguation page`);
      } else {
        stories.set(el.z, cutStory(page.extract));
      }
    });
  }
  if (errors.length > 0) {
    return { ok: false, errors, warnings, report };
  }

  CONFIG.trend.forEach((property) => {
    const series = trendSeries(elements, property);
    report.push(`trend ${property.label}: ${series.points.length} of ${elements.length} elements`);
  });
  report.push(`elements without any trend value (curve shown, no mark): ${elements.filter((el) => !trendFor(el, elements).mark).map((el) => el.symbol).join(' ')}`);

  // Day files, each checked through the transform.
  const files = [];
  plan.days.forEach((d) => {
    const el = byZ.get(d.z);
    const day = buildDay(d.mmdd, el, d.event, { story: stories.get(d.z), trend: trendFor(el, elements) });
    const text = JSON.stringify(day);
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > CONFIG.maxDayFileBytes) {
      errors.push(`${d.mmdd} ${el.symbol}: day file has ${bytes} bytes (max ${CONFIG.maxDayFileBytes})`);
    }
    [0, 1].forEach((hour) => {
      const [month, dayOfMonth] = d.mmdd.split('-').map(Number);
      const now = new Date(Date.UTC(2028, month - 1, dayOfMonth, 10 + hour)); // 2028: leap year, 11/12 h Vienna
      const out = transformModule.transform({ IDX_0: day }, now);
      const outBytes = Buffer.byteLength(JSON.stringify(out), 'utf8');
      if (!out.ok) {
        errors.push(`${d.mmdd} ${el.symbol}: the transform does not show this day`);
      } else if (outBytes > transformModule.CONFIG.maxOutputBytes) {
        errors.push(`${d.mmdd} ${el.symbol}: transform output ${outBytes} bytes`);
      } else if (d.event && !out.anniversary_line) {
        errors.push(`${d.mmdd} ${el.symbol}: anniversary line missing`);
      }
    });
    files.push([d.mmdd, text]);
  });
  if (errors.length > 0) {
    return { ok: false, errors, warnings, report };
  }
  const daysDir = path.join(options.outDir, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  files.forEach(([mmdd, text]) => fs.writeFileSync(path.join(daysDir, `${mmdd}.json`), text + '\n'));
  const index = {
    seed: CONFIG.seed,
    build_date: new Date().toISOString().slice(0, 10),
    days: files.length,
    anniversary_days: plan.counts.anniversary_days,
    pool_days: plan.counts.pool_days,
    elements: CONFIG.elementCount,
    losers: plan.losers.map((l) => ({ symbol: symbolOf(l.z), mmdd: l.mmdd, winner: symbolOf(l.winner) })),
  };
  fs.writeFileSync(path.join(options.outDir, 'index.json'), JSON.stringify(index, null, 1) + '\n');
  report.push(`wrote ${files.length} day files to ${daysDir}`);
  return { ok: true, errors, warnings, report };
}

/**
 * Command-line entry point; sets process.exitCode.
 */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await build(options);
  result.report.forEach((line) => console.log(line));
  result.warnings.forEach((message) => console.warn(`warning: ${message}`));
  if (!result.ok) {
    console.error(`BUILD FAILED (${result.errors.length} problem(s)):`);
    result.errors.forEach((message) => console.error(`  - ${message}`));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
