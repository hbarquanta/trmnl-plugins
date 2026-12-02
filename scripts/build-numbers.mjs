#!/usr/bin/env node
// Build script for the TRMNL plugin "Number of the Day" (version 2; run by hand or in CI, never at render time).
// Reads the curated list (366 entries, one per calendar day MM-DD including 02-29), checks every entry and writes
// one day file per entry, data/days/MM-DD.json. Writes nothing if any check fails.
// Spec: docs/specs/number-of-the-day.md
//
// Usage: node scripts/build-numbers.mjs [--list FILE] [--out DIR] [--allow-partial]
//   --list FILE       curated list (default plugins/number-of-the-day/data/numbers.json)
//   --out DIR         data directory to write days/ into (default plugins/number-of-the-day/data)
//   --allow-partial   accept a list that does not cover all 366 dates (fixtures, drafts); every other check stays
//
// KaTeX (for the value_tex check) comes from the project-local devDependency (package.json, same version as the
// markup's CDN KaTeX); KATEX_PATH may point to another unpacked katex package. Without KaTeX every entry fails.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  daysPerYear: 366, // MM-DD dates of a leap year
  kinds: ['integer', 'prime', 'math constant', 'physical constant', 'ratio', 'record', 'curiosity'],
  plots: ['ulam', 'digits', 'continued_fraction', 'factor_tree', 'none'],
  nameMaxChars: 60,
  valueTexMaxChars: 120,
  valuePlainMaxChars: 80,
  hookMaxChars: 90,
  storyMaxChars: 260,
  factsMin: 2,
  factsMax: 3,
  factLabelMaxChars: 24,
  factValueMaxChars: 40,
  sourcesMin: 1,
  digitsMin: 10, // digit characters needed for the digit histogram
  digitsMaxChars: 400,
  cfMinTerms: 2,
  cfMaxTerms: 60,
  maxDayFileBytes: 4000, // bytes of one day file (the transform output limit is 4500)
};

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DATA_DIR = path.join(REPO_DIR, 'plugins', 'number-of-the-day', 'data');
const require = createRequire(import.meta.url);
// The transform computes the plots and the output (CommonJS module, L-05).
const transformModule = require(path.join(REPO_DIR, 'plugins', 'number-of-the-day', 'src', 'transform.js'));

// Days in each month of a leap year.
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ---------------------------------------------------------------------------------------------
// KaTeX
// ---------------------------------------------------------------------------------------------

let katexModule; // undefined = not looked up yet, null = not found

/**
 * Find KaTeX: the project-local `katex` package, else KATEX_PATH (package directory or dist/katex.js).
 * @returns {object|null} the katex module, or null if none is available.
 */
export function loadKatex() {
  if (katexModule !== undefined) {
    return katexModule;
  }
  katexModule = null;
  const candidates = ['katex'];
  if (process.env.KATEX_PATH) {
    candidates.push(path.resolve(process.env.KATEX_PATH));
  }
  for (const candidate of candidates) {
    try {
      const loaded = require(candidate);
      const katex = loaded && typeof loaded.renderToString === 'function' ? loaded : loaded && loaded.default;
      if (katex && typeof katex.renderToString === 'function') {
        katexModule = katex;
        break;
      }
    } catch (error) {
      // try the next candidate
    }
  }
  return katexModule;
}

/**
 * Check that a TeX string parses with KaTeX in display mode (as the markup's fit step renders it).
 * @param {string} tex - TeX source.
 * @param {object|null} katex - katex module (null: not available).
 * @returns {string|null} problem text, or null if it parses.
 */
export function texProblem(tex, katex) {
  if (!katex) {
    return 'value_tex not checked: KaTeX not found (npm install, or set KATEX_PATH)';
  }
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: true });
    return null;
  } catch (error) {
    return `value_tex does not parse: ${String(error.message).split('\n')[0]}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Checks (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Whether a string is a valid "MM-DD" date of a leap year.
 * @param {*} date - candidate.
 * @returns {boolean} true for "01-01" .. "12-31" including "02-29".
 */
export function isValidDate(date) {
  const match = /^(\d\d)-(\d\d)$/.exec(typeof date === 'string' ? date : '');
  if (!match) {
    return false;
  }
  const month = Number(match[1]);
  const day = Number(match[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= MONTH_DAYS[month - 1];
}

/**
 * All 366 dates of a leap year in order.
 * @returns {string[]} "01-01" .. "12-31".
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
 * Problems of a text field: missing, empty or longer than `max` characters (code points).
 * @param {object} entry - list entry.
 * @param {string} key - field name.
 * @param {number} max - maximum characters.
 * @returns {string[]} problems.
 */
function textProblems(entry, key, max) {
  const value = entry[key];
  if (typeof value !== 'string' || value.trim() === '') {
    return [`${key} missing or empty`];
  }
  const length = [...value].length;
  return length > max ? [`${key} has ${length} characters (max ${max})`] : [];
}

/**
 * Check one list entry: fields and lengths, kind, facts, sources, KaTeX, plot hint (the plot must compute with
 * the plugin's own transform) and the transform's output (ok, plot kept within the size budget).
 * @param {object} entry - { date, value_tex, value_plain, name, kind, hook, facts, story, sources, plot,
 *   digits?, cf? }.
 * @param {{katex?: object|null}} [options] - katex module (default loadKatex(); null = not available).
 * @returns {string[]} problems (empty when the entry is good).
 */
export function validateEntry(entry, { katex } = {}) {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    return ['entry is not an object'];
  }
  const problems = [];
  if (!isValidDate(entry.date)) {
    problems.push(`date "${entry.date}" is not a valid MM-DD date`);
  }
  problems.push(...textProblems(entry, 'name', CONFIG.nameMaxChars));
  problems.push(...textProblems(entry, 'value_tex', CONFIG.valueTexMaxChars));
  problems.push(...textProblems(entry, 'value_plain', CONFIG.valuePlainMaxChars));
  problems.push(...textProblems(entry, 'hook', CONFIG.hookMaxChars));
  problems.push(...textProblems(entry, 'story', CONFIG.storyMaxChars));
  if (!CONFIG.kinds.includes(entry.kind)) {
    problems.push(`kind "${entry.kind}" is not one of: ${CONFIG.kinds.join(', ')}`);
  }

  const facts = entry.facts;
  if (!Array.isArray(facts) || facts.length < CONFIG.factsMin || facts.length > CONFIG.factsMax) {
    problems.push(`facts must be ${CONFIG.factsMin} to ${CONFIG.factsMax} [label, value] pairs`);
  } else {
    facts.forEach((pair, i) => {
      if (!Array.isArray(pair) || pair.length !== 2 || pair.some((part) => typeof part !== 'string' || part.trim() === '')) {
        problems.push(`facts[${i}] is not a [label, value] pair of non-empty strings`);
        return;
      }
      if ([...pair[0]].length > CONFIG.factLabelMaxChars) {
        problems.push(`facts[${i}] label longer than ${CONFIG.factLabelMaxChars} characters`);
      }
      if ([...pair[1]].length > CONFIG.factValueMaxChars) {
        problems.push(`facts[${i}] value longer than ${CONFIG.factValueMaxChars} characters`);
      }
    });
  }

  const sources = entry.sources;
  if (!Array.isArray(sources) || sources.length < CONFIG.sourcesMin) {
    problems.push(`sources must list at least ${CONFIG.sourcesMin} URL`);
  } else {
    sources.forEach((url, i) => {
      if (typeof url !== 'string' || !/^https?:\/\/[^\s/]+\.[^\s/]+\/?\S*$/.test(url)) {
        problems.push(`sources[${i}] is not an http(s) URL`);
      }
    });
  }

  if (typeof entry.value_tex === 'string' && entry.value_tex.trim() !== '') {
    const problem = texProblem(entry.value_tex, katex === undefined ? loadKatex() : katex);
    if (problem) {
      problems.push(problem);
    }
  }

  problems.push(...plotProblems(entry));
  if (problems.length > 0) {
    return problems;
  }

  // The transform must show this entry, with its plot, within the output budget.
  const record = buildDay(entry);
  const bytes = Buffer.byteLength(JSON.stringify(record), 'utf8');
  if (bytes > CONFIG.maxDayFileBytes) {
    problems.push(`day file has ${bytes} bytes (max ${CONFIG.maxDayFileBytes})`);
  }
  const output = transformModule.transform({ IDX_0: record });
  if (!output || output.ok !== true) {
    problems.push('the transform does not show this entry');
  } else if (record.plot !== 'none' && output.plot === null) {
    problems.push('the transform drops the plot (output over budget)');
  }
  return problems;
}

/**
 * Problems of the plot hint and the fields it needs (digits, cf, an integer value_plain).
 * @param {object} entry - list entry.
 * @returns {string[]} problems.
 */
function plotProblems(entry) {
  const plot = entry.plot === undefined ? 'none' : entry.plot;
  if (!CONFIG.plots.includes(plot)) {
    return [`plot "${plot}" is not one of: ${CONFIG.plots.join(', ')}`];
  }
  const problems = [];
  if (entry.digits !== undefined) {
    if (typeof entry.digits !== 'string' || !/^[0-9]+$/.test(entry.digits) || entry.digits.length > CONFIG.digitsMaxChars) {
      problems.push(`digits must be a string of at most ${CONFIG.digitsMaxChars} characters 0-9 (decimal places only)`);
    }
  }
  if (entry.cf !== undefined) {
    const cf = entry.cf;
    const valid = Array.isArray(cf) && cf.length >= CONFIG.cfMinTerms && cf.length <= CONFIG.cfMaxTerms
      && cf.every((a, k) => Number.isSafeInteger(a) && (k === 0 || a >= 1));
    if (!valid) {
      problems.push(`cf must be ${CONFIG.cfMinTerms} to ${CONFIG.cfMaxTerms} integers [a0, a1, ...] with a1... >= 1`);
    }
  }
  if (plot === 'digits' && typeof entry.digits !== 'string') {
    problems.push('plot "digits" needs a digits string');
  }
  if (plot === 'continued_fraction' && entry.cf === undefined) {
    problems.push('plot "continued_fraction" needs a cf array');
  }
  if (problems.length === 0 && plot !== 'none' && transformModule.computePlot(buildDay(entry)) === null) {
    const needs = {
      ulam: 'value_plain must be an integer from 1 to 10000',
      factor_tree: 'value_plain must be an integer from 2 to 10^12',
      digits: `digits needs at least ${CONFIG.digitsMin} digits`,
      continued_fraction: 'cf is not usable',
    }[plot];
    problems.push(`plot "${plot}" does not compute: ${needs}`);
  }
  return problems;
}

/**
 * Check the whole list: every entry, unique dates and, unless partial, all 366 dates (02-29 included).
 * Neighbouring days with the same kind are warnings (the spec's spread rule), only for a full list.
 * @param {*} list - parsed list.
 * @param {{allowPartial?: boolean, katex?: object|null}} [options] - partial lists skip the coverage check.
 * @returns {{errors: string[], warnings: string[]}} problems.
 */
export function validateList(list, { allowPartial = false, katex } = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(list)) {
    return { errors: ['the list is not an array'], warnings };
  }
  const byDate = new Map();
  list.forEach((entry, i) => {
    const label = `#${i} ${entry && entry.date} ${entry && entry.name}`;
    validateEntry(entry, { katex }).forEach((problem) => errors.push(`${label}: ${problem}`));
    if (entry && isValidDate(entry.date)) {
      if (byDate.has(entry.date)) {
        errors.push(`${label}: date ${entry.date} used twice`);
      }
      byDate.set(entry.date, entry);
    }
  });
  if (!allowPartial) {
    if (list.length !== CONFIG.daysPerYear) {
      errors.push(`the list has ${list.length} entries (need ${CONFIG.daysPerYear})`);
    }
    const missing = allDates().filter((date) => !byDate.has(date));
    if (missing.length > 0) {
      errors.push(`dates without an entry: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ', ...' : ''}`);
    }
    const dates = allDates();
    dates.forEach((date, i) => {
      const next = dates[(i + 1) % dates.length];
      const a = byDate.get(date);
      const b = byDate.get(next);
      if (a && b && a.kind === b.kind) {
        warnings.push(`${date} and ${next} share the kind "${a.kind}"`);
      }
    });
  }
  return { errors, warnings };
}

/**
 * The day file for one entry: the known fields in a fixed order; plot defaults to "none"; digits and cf only when
 * given.
 * @param {object} entry - validated list entry.
 * @returns {object} day file record.
 */
export function buildDay(entry) {
  const record = {
    date: entry.date,
    value_tex: entry.value_tex,
    value_plain: entry.value_plain,
    name: entry.name,
    kind: entry.kind,
    hook: entry.hook,
    facts: entry.facts,
    story: entry.story,
    sources: entry.sources,
    plot: entry.plot === undefined ? 'none' : entry.plot,
  };
  if (entry.digits !== undefined) {
    record.digits = entry.digits;
  }
  if (entry.cf !== undefined) {
    record.cf = entry.cf;
  }
  return record;
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {{listFile: string, outDir: string, allowPartial: boolean}} options.
 */
export function parseArgs(argv) {
  const options = { listFile: null, outDir: DEFAULT_DATA_DIR, allowPartial: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--list') {
      options.listFile = path.resolve(argv[++i]);
    } else if (arg === '--out') {
      options.outDir = path.resolve(argv[++i]);
    } else if (arg === '--allow-partial') {
      options.allowPartial = true;
    } else {
      throw new Error(`unknown option ${arg}`);
    }
  }
  options.listFile = options.listFile || path.join(options.outDir, 'numbers.json');
  return options;
}

/**
 * Check the list and write the day files. Writes nothing if any check fails.
 * @param {{listFile: string, outDir: string, allowPartial: boolean}} options - see parseArgs.
 * @returns {{ok: boolean, errors: string[], warnings: string[], count: number}} result.
 */
export function build(options) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(options.listFile, 'utf8'));
  } catch (error) {
    return { ok: false, errors: [`cannot read ${options.listFile}: ${error.message}`], warnings: [], count: 0 };
  }
  const { errors, warnings } = validateList(list, { allowPartial: options.allowPartial });
  if (errors.length > 0) {
    return { ok: false, errors, warnings, count: 0 };
  }
  const daysDir = path.join(options.outDir, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  list.forEach((entry) => {
    fs.writeFileSync(path.join(daysDir, `${entry.date}.json`), JSON.stringify(buildDay(entry)) + '\n');
  });
  return { ok: true, errors: [], warnings, count: list.length };
}

/**
 * Command-line entry point; sets process.exitCode.
 */
function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = build(options);
  result.warnings.forEach((message) => console.warn(`warning: ${message}`));
  if (!result.ok) {
    console.error(`BUILD FAILED (${result.errors.length} problem(s)):`);
    result.errors.forEach((message) => console.error(`  - ${message}`));
    process.exitCode = 1;
    return;
  }
  console.log(`built ${result.count} day files in ${path.join(options.outDir, 'days')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
