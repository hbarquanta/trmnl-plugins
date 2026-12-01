#!/usr/bin/env node
// Build script for the TRMNL plugin "Number of the Day": OEIS snapshot (run by hand, never at render time).
// For each n in the range, asks the OEIS search for n (one request per second) and writes data/oeis/NNN.json with
// the total number of sequences that contain n and the three sequences OEIS ranks first.
// OEIS content is CC BY-SA 4.0; the plugin credits "OEIS (CC BY-SA 4.0)".
// Spec: docs/specs/number-of-the-day.md
//
// The search is requested as fmt=text: the fmt=json answer is a bare list of the first 10 results without the
// total count, while the text answer has both ("Showing 1-10 of 7833", %I and %N lines), so one request suffices.
// For very common numbers (1, 2, 3, ...) OEIS answers "Too many results" without count or sequences; then the count
// is stored as null and the top sequences come from a second search restricted to keyword:core (OEIS's own set of
// best-known sequences).
//
// Usage: node scripts/build-number-oeis.mjs [--from N] [--to N] [--cache DIR] [--offline DIR] [--out DIR]
//   --from N       first number (default 1)
//   --to N         last number (default 366)
//   --cache DIR    save fetched responses to DIR
//   --offline DIR  read cached responses from DIR instead of fetching
//   --out DIR      directory for NNN.json (default plugins/number-of-the-day/data/oeis)
// Cache file names: oeis_<NNN>.txt (plain search), oeis_<NNN>_core.txt (keyword:core search, only after "Too many")

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  userAgent: 'trmnl-number-of-the-day-build/1.0 (+https://github.com/hbarquanta/trmnl-plugins)',
  searchUrl: 'https://oeis.org/search',
  pauseMs: 1000, // milliseconds between two requests (OEIS asks for 1 request per second at most)
  retries: 2, // extra attempts after HTTP 429 / 5xx
  retryWaitMs: 5000, // milliseconds before a retry
  from: 1,
  to: 366,
  topCount: 3, // sequences kept per number
  maxNameChars: 80, // characters of a sequence name, the ellipsis included
  maxFileBytes: 2048, // bytes per day file
  ellipsis: String.fromCharCode(8230), // horizontal ellipsis
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = path.join(REPO_DIR, 'plugins', 'number-of-the-day', 'data', 'oeis');

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Three-digit file stem of a number.
 * @param {number} n - 1..999.
 * @returns {string} e.g. "007".
 */
export function stem(n) {
  return String(n).padStart(3, '0');
}

/**
 * Cut a sequence name to the character limit, ending in an ellipsis if cut.
 * @param {string} name - raw name.
 * @param {number} limit - maximum characters.
 * @returns {string} collapsed and shortened name.
 */
export function shortenName(name, limit) {
  const text = name.replace(/\s+/g, ' ').trim();
  if (text.length <= limit) {
    return text;
  }
  return text.slice(0, limit - 1).trimEnd() + CONFIG.ellipsis;
}

/**
 * Parse the OEIS search answer in text format.
 * @param {string} text - body of https://oeis.org/search?q=<n>&fmt=text.
 * @returns {{count: number|null, tooMany: boolean, top: Array<{a: string, name: string}>}} total number of matching
 *   sequences (0 for "No results", null for "Too many results") and the sequences in OEIS order, names shortened.
 * @throws {Error} if the answer has none of a count line, "No results" or "Too many results".
 */
export function parseOeisText(text) {
  const countMatch = text.match(/^Showing \d+-\d+ of (\d+)/m);
  const tooMany = /^Too many results/m.test(text);
  let count = 0;
  if (countMatch) {
    count = Number(countMatch[1]);
  } else if (tooMany) {
    count = null;
  } else if (!/^No results/m.test(text)) {
    throw new Error('OEIS answer without a result count');
  }
  const top = [];
  const seen = new Set();
  for (const line of text.split('\n')) {
    const nameMatch = line.match(/^%N (A\d{6,7}) (.*)$/);
    if (nameMatch && !seen.has(nameMatch[1])) {
      seen.add(nameMatch[1]);
      top.push({ a: nameMatch[1], name: shortenName(nameMatch[2], CONFIG.maxNameChars) });
    }
  }
  return { count, tooMany, top };
}

/**
 * Day file content for n.
 * @param {number} n - the number.
 * @param {{count: number|null, top: Array}} parsed - from parseOeisText (top possibly from the core search).
 * @returns {{n: number, count: number|null, top: Array<{a: string, name: string}>}} at most topCount sequences;
 *   count null means OEIS reported too many results to count.
 */
export function dayFile(n, parsed) {
  return { n, count: parsed.count, top: parsed.top.slice(0, CONFIG.topCount) };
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
 * Source of OEIS answers: network (optionally cached to disk) or a cache directory (offline).
 * @param {{offlineDir?: string, cacheDir?: string}} options - modes.
 * @returns {{get: function(number, boolean): Promise<string|null>}} get(n, core) -> answer text of the plain search
 *   (core false) or the keyword:core search (core true), or null if offline and not cached.
 */
export function makeSource({ offlineDir, cacheDir }) {
  let lastRequest = 0;

  async function fetchText(url) {
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const wait = lastRequest + CONFIG.pauseMs - Date.now();
      if (wait > 0) {
        await sleep(wait);
      }
      lastRequest = Date.now();
      const response = await fetch(url, { headers: { 'User-Agent': CONFIG.userAgent, Accept: 'text/plain' } });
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
    async get(n, core = false) {
      const name = core ? `oeis_${stem(n)}_core.txt` : `oeis_${stem(n)}.txt`;
      if (offlineDir) {
        const file = path.join(offlineDir, name);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      }
      const query = core ? `${n}+keyword:core` : String(n);
      const text = await fetchText(`${CONFIG.searchUrl}?q=${query}&fmt=text`);
      if (cacheDir) {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(path.join(cacheDir, name), text);
      }
      return text;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------------------------

/**
 * Parse command-line arguments.
 * @param {string[]} argv - arguments after the script name.
 * @returns {{from: number, to: number, cacheDir: string|null, offlineDir: string|null, outDir: string}} options.
 */
export function parseArgs(argv) {
  const options = { from: CONFIG.from, to: CONFIG.to, cacheDir: null, offlineDir: null, outDir: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--from') {
      options.from = Number(argv[++i]);
    } else if (arg === '--to') {
      options.to = Number(argv[++i]);
    } else if (arg === '--cache') {
      options.cacheDir = path.resolve(argv[++i]);
    } else if (arg === '--offline') {
      options.offlineDir = path.resolve(argv[++i]);
    } else if (arg === '--out') {
      options.outDir = path.resolve(argv[++i]);
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  const valid = Number.isInteger(options.from) && Number.isInteger(options.to) && options.from >= 1
    && options.to <= 999 && options.from <= options.to;
  if (!valid) {
    throw new Error(`bad range --from ${options.from} --to ${options.to} (need 1 <= from <= to <= 999)`);
  }
  return options;
}

/**
 * Fetch (or read) and write the day files of the range.
 * @param {object} options - see parseArgs.
 * @returns {Promise<{ok: boolean, written: Array<{n: number, count: number|null}>, errors: string[]}>} summary.
 */
export async function build(options) {
  const source = makeSource({ offlineDir: options.offlineDir, cacheDir: options.cacheDir });
  const written = [];
  const errors = [];
  fs.mkdirSync(options.outDir, { recursive: true });
  for (let n = options.from; n <= options.to; n += 1) {
    try {
      const text = await source.get(n);
      if (text === null) {
        errors.push(`${n}: not in the offline cache`);
        continue;
      }
      const parsed = parseOeisText(text);
      if (parsed.tooMany) {
        const coreText = await source.get(n, true);
        if (coreText === null) {
          errors.push(`${n}: core search not in the offline cache`);
          continue;
        }
        parsed.top = parseOeisText(coreText).top;
      }
      const file = dayFile(n, parsed);
      const json = JSON.stringify(file);
      const bytes = Buffer.byteLength(json, 'utf8');
      if (bytes > CONFIG.maxFileBytes) {
        errors.push(`${n}: ${bytes} bytes > ${CONFIG.maxFileBytes}`);
        continue;
      }
      fs.writeFileSync(path.join(options.outDir, `${stem(n)}.json`), json + '\n');
      written.push({ n, count: file.count });
    } catch (error) {
      errors.push(`${n}: ${error.message}`);
    }
  }
  return { ok: errors.length === 0, written, errors };
}

/**
 * Command-line entry point.
 * @returns {Promise<void>} sets process.exitCode.
 */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await build(options);
  result.written.forEach((entry) => console.log(`${stem(entry.n)}: count ${entry.count}`));
  if (!result.ok) {
    console.error(`BUILD FAILED (${result.errors.length} problem(s)):`);
    result.errors.forEach((message) => console.error(`  - ${message}`));
    process.exitCode = 1;
    return;
  }
  console.log(`wrote ${result.written.length} files into ${options.outDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
