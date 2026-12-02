#!/usr/bin/env node
// Build script for the TRMNL plugin "Equation of the Day" (run by hand or in CI, never at render time).
// Reads the curated list, fetches Wikidata wbgetentities (P2534, label, enwiki sitelink; batches of up to 50 ids)
// and the Wikipedia summary extract, runs the checks and writes data/days/MM-DD.json (366 calendar dates, 02-29 included) and data/index.json.
// Writes nothing if any check fails.
// Spec: docs/specs/equation-of-the-day.md
//
// Usage: node scripts/build-equations.mjs [--limit N] [--offline DIR] [--cache DIR] [--list FILE] [--out DIR]
//   --limit N      only the first N equations of the list (testing)
//   --offline DIR  read cached responses from DIR instead of fetching
//   --cache DIR    save fetched responses to DIR
//   --list FILE    curated list (default plugins/equation-of-the-day/data/equations.json)
//   --out DIR      data directory to write days/ and index.json into (default plugins/equation-of-the-day/data)
// Cache file names: wikidata_<QID>.json (one { entities: { QID: ... } } per id), wiki_<title>.json
// (<title> = wiki title with spaces as underscores, URL-encoded).
//
// KaTeX (for the tex check): the repo has no package.json, so nothing is installed. The script first tries
// `import('katex')` (a project-local node_modules, should one ever exist), then the environment variable
// KATEX_PATH: the path of an unpacked katex package directory (the one holding package.json) or of its
// dist/katex.js. Example: `npm pack katex@0.16.x` into a scratch dir, unpack, then
//   KATEX_PATH=/path/to/package node scripts/build-equations.mjs
// Without KaTeX every entry fails the tex check (the build never skips it silently).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  userAgent: 'trmnl-equation-of-the-day-build/1.0 (+https://github.com/hbarquanta/trmnl-plugins)',
  pauseMs: 1000, // milliseconds between two requests (1 request per second, sequential)
  retries: 3, // extra attempts after HTTP 429 / 5xx or a network error
  retryWaitMs: 5000, // milliseconds before a retry (doubled each time)
  wikidataBatch: 50, // ids per wbgetentities request (API limit for normal users)
  daysPerYear: 366, // calendar-date files 01-01..12-31 incl. 02-29 (day N of the cycle = day N of leapYear)
  leapYear: 2028, // leap year whose day N names the date of cycle day N (keeps the old day-of-year mapping)
  seed: 20261130, // seed of the shuffled cycle (fixed: reproducible)
  maxHookChars: 90,
  maxNameChars: 60,
  maxMeaningChars: 40,
  minSymbols: 2,
  maxSymbols: 5,
  maxTexChars: 300, // characters of the display equation
  storyMaxChars: 1000, // characters of the extract kept in the day file (the transform cuts it to 260)
  maxDayFileBytes: 8000, // bytes per day file
  fields: ['classical mechanics', 'electromagnetism', 'thermodynamics & statistical mechanics', 'quantum mechanics',
    'relativity & cosmology', 'waves & optics', 'fluids', 'chemistry', 'mathematics', 'probability & information',
    'biology & dynamics'],
  formulaProperty: 'P2534', // Wikidata "defining formula"
  wikidataApi: 'https://www.wikidata.org/w/api.php',
  wikidataPage: 'https://www.wikidata.org/wiki',
  wikiSummary: 'https://en.wikipedia.org/api/rest_v1/page/summary',
  wikiPage: 'https://en.wikipedia.org/wiki',
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_DATA_DIR = path.join(REPO_DIR, 'plugins', 'equation-of-the-day', 'data');
const require = createRequire(import.meta.url);
// The transform validates plot hints (CommonJS module).
const { plotLines } = require(path.join(REPO_DIR, 'plugins', 'equation-of-the-day', 'src', 'transform.js'));

// ---------------------------------------------------------------------------------------------
// KaTeX
// ---------------------------------------------------------------------------------------------

let katexModule; // undefined = not looked up yet, null = not found

/**
 * Find KaTeX: a project-local `katex` package, else KATEX_PATH (package directory or dist/katex.js).
 * @returns {object|null} the katex module, or null if none is available.
 */
export function loadKatex() {
  if (katexModule !== undefined) {
    return katexModule;
  }
  katexModule = null;
  const candidates = ['katex'];
  const fromEnv = process.env.KATEX_PATH;
  if (fromEnv) {
    candidates.push(path.resolve(fromEnv));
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
 * Check that a TeX string parses with KaTeX in display mode.
 * @param {string} tex - TeX source.
 * @param {object|null} katex - katex module (null: not available).
 * @returns {string|null} problem text, or null if it parses.
 */
export function texProblem(tex, katex) {
  if (!katex) {
    return 'tex not checked: KaTeX not found (set KATEX_PATH)';
  }
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: true });
    return null;
  } catch (error) {
    return `tex does not parse: ${String(error.message).split('\n')[0]}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Normalise a Wikipedia title for comparison (underscores as spaces, trimmed, first letter upper case).
 * @param {string} title - title.
 * @returns {string} normalised title.
 */
export function normaliseTitle(title) {
  const spaced = String(title).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The Wikidata entity of a QID from a wbgetentities response (or the entity itself).
 * @param {object} wikidata - { entities: { QID: entity } } or an entity { id, ... }.
 * @param {string} qid - Wikidata id.
 * @returns {object|null} entity, or null if absent or marked missing.
 */
export function entityOf(wikidata, qid) {
  if (!wikidata || typeof wikidata !== 'object') {
    return null;
  }
  let entity = null;
  if (wikidata.entities && typeof wikidata.entities === 'object') {
    entity = wikidata.entities[qid] || null;
  } else if (wikidata.id === qid) {
    entity = wikidata;
  }
  if (!entity || Object.prototype.hasOwnProperty.call(entity, 'missing') || entity.id !== qid) {
    return null;
  }
  return entity;
}

/**
 * Defining formulas (P2534) of an entity, as TeX strings.
 * @param {object} entity - Wikidata entity.
 * @returns {string[]} formulas (empty if none).
 */
export function definingFormulas(entity) {
  const claims = entity && entity.claims ? entity.claims[CONFIG.formulaProperty] : undefined;
  if (!Array.isArray(claims)) {
    return [];
  }
  return claims
    .map((claim) => claim && claim.mainsnak && claim.mainsnak.datavalue ? claim.mainsnak.datavalue.value : undefined)
    .filter((value) => typeof value === 'string');
}

/**
 * Validate the fields of one curated entry (no network data).
 * @param {object} entry - curated entry.
 * @returns {string[]} problems (empty if fine).
 */
export function fieldProblems(entry) {
  const problems = [];
  if (!entry || typeof entry !== 'object') {
    return ['entry is not an object'];
  }
  if (typeof entry.qid !== 'string' || !/^Q[1-9]\d*$/.test(entry.qid)) {
    problems.push('qid must look like Q123');
  }
  for (const field of ['name', 'wiki', 'tex', 'hook']) {
    if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
      problems.push(`${field} missing`);
    }
  }
  if (typeof entry.name === 'string' && entry.name.length > CONFIG.maxNameChars) {
    problems.push(`name longer than ${CONFIG.maxNameChars} characters`);
  }
  // who and year are null when the article does not settle them (an honest gap beats a guess).
  if (entry.who !== null && entry.who !== undefined && (typeof entry.who !== 'string' || entry.who.trim() === '')) {
    problems.push('who must be a non-empty string or null');
  }
  if (entry.year !== null && entry.year !== undefined
    && !(Number.isInteger(entry.year) || (typeof entry.year === 'string' && entry.year.trim() !== ''))) {
    problems.push('year must be an integer, a non-empty string or null');
  }
  if (!CONFIG.fields.includes(entry.field)) {
    problems.push(`field "${entry.field}" not allowed`);
  }
  if (typeof entry.tex === 'string' && entry.tex.length > CONFIG.maxTexChars) {
    problems.push(`tex longer than ${CONFIG.maxTexChars} characters`);
  }
  if (typeof entry.hook === 'string' && entry.hook.length > CONFIG.maxHookChars) {
    problems.push(`hook longer than ${CONFIG.maxHookChars} characters`);
  }
  if (entry.tex_source !== undefined && entry.tex_source !== 'curated' && entry.tex_source !== 'wikidata') {
    problems.push('tex_source must be "curated", "wikidata" or absent');
  }
  if (!Array.isArray(entry.symbols) || entry.symbols.length < CONFIG.minSymbols || entry.symbols.length > CONFIG.maxSymbols) {
    problems.push(`symbols must hold ${CONFIG.minSymbols}-${CONFIG.maxSymbols} pairs`);
  } else {
    entry.symbols.forEach((pair, index) => {
      const valid = Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string'
        && pair[0].trim() !== '' && pair[1].trim() !== '';
      if (!valid) {
        problems.push(`symbol ${index + 1} must be [tex, meaning]`);
      } else if (pair[1].length > CONFIG.maxMeaningChars) {
        problems.push(`symbol ${index + 1} meaning longer than ${CONFIG.maxMeaningChars} characters`);
      }
    });
  }
  if (entry.plot !== null && plotLines(entry.plot) === null) {
    problems.push('plot hint unknown (not null and not computable by the transform)');
  }
  return problems;
}

/**
 * Run every check for one entry: fields, KaTeX, Wikidata (QID resolves, enwiki sitelink equals `wiki`),
 * Wikipedia (page exists, not a disambiguation page).
 * @param {object} entry - curated entry.
 * @param {{wikidata: object, wiki: object|null, katex?: object|null}} data - wbgetentities response (or the
 *   entity), Wikipedia summary JSON (null if the page does not exist), optional katex module (default loadKatex()).
 * @returns {{ok: boolean, errors: string[]}} errors are build failures.
 */
export function checkEntry(entry, { wikidata, wiki, katex } = {}) {
  const errors = fieldProblems(entry);
  if (entry && typeof entry === 'object') {
    if (typeof entry.tex === 'string' && entry.tex.trim() !== '') {
      const problem = texProblem(entry.tex, katex === undefined ? loadKatex() : katex);
      if (problem) {
        errors.push(problem);
      }
    }
    const entity = entityOf(wikidata, entry.qid);
    if (!entity) {
      errors.push(`QID ${entry.qid} does not resolve on Wikidata`);
    } else {
      const sitelink = entity.sitelinks && entity.sitelinks.enwiki ? entity.sitelinks.enwiki.title : undefined;
      if (typeof sitelink !== 'string') {
        errors.push('Wikidata item has no English Wikipedia sitelink');
      } else if (typeof entry.wiki === 'string' && normaliseTitle(sitelink) !== normaliseTitle(entry.wiki)) {
        errors.push(`sitelink "${sitelink}" differs from wiki "${entry.wiki}"`);
      }
    }
    if (!wiki || typeof wiki !== 'object' || (typeof wiki.type === 'string' && wiki.type.includes('not_found'))) {
      errors.push('Wikipedia page missing');
    } else {
      if (wiki.type === 'disambiguation') {
        errors.push('Wikipedia page is a disambiguation page');
      }
      if (typeof wiki.extract !== 'string' || wiki.extract.trim() === '') {
        errors.push('Wikipedia extract is empty');
      }
    }
  }
  return { ok: errors.length === 0, errors };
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
 * @param {function(): number} random - generator in [0, 1).
 * @returns {Array} shuffled copy.
 */
function shuffleWith(items, random) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Order one cycle so that no two neighbours share a field where possible: at each step take, among the
 * fields that differ from the previous one, the field with the most entries left (ties: earliest in the
 * shuffled order), and from it the next entry in shuffled order.
 * @param {Array} shuffled - entries of the cycle in shuffled order.
 * @param {string|null} previousField - field of the day before the cycle starts.
 * @returns {Array} reordered entries.
 */
function spreadFields(shuffled, previousField) {
  const queues = new Map(); // field -> entries in shuffled order
  shuffled.forEach((entry) => {
    if (!queues.has(entry.field)) {
      queues.set(entry.field, []);
    }
    queues.get(entry.field).push(entry);
  });
  const order = [];
  let previous = previousField;
  while (order.length < shuffled.length) {
    let best = null;
    let bestAny = null;
    for (const [field, queue] of queues) { // Map keeps first-seen (shuffled) order: deterministic ties
      if (queue.length === 0) {
        continue;
      }
      if (bestAny === null || queue.length > queues.get(bestAny).length) {
        bestAny = field;
      }
      if (field !== previous && (best === null || queue.length > queues.get(best).length)) {
        best = field;
      }
    }
    const chosen = best !== null ? best : bestAny; // same field again only when nothing else is left
    order.push(queues.get(chosen).shift());
    previous = chosen;
  }
  return order;
}

/**
 * The entry of every day 1..366: the list cycled in seeded shuffles (a fresh shuffle per cycle), each cycle
 * ordered so that no field appears twice in a row where possible (also across cycle borders).
 * @param {Array} list - entries with a `field`.
 * @param {number} [seed] - integer seed (default CONFIG.seed).
 * @returns {Array} 366 entries; element d-1 is the equation of day d (empty for an empty list).
 */
export function seededDays(list, seed = CONFIG.seed) {
  if (!Array.isArray(list) || list.length === 0) {
    return [];
  }
  const random = seededRandom(seed);
  const days = [];
  let previousField = null;
  while (days.length < CONFIG.daysPerYear) {
    const cycle = spreadFields(shuffleWith(list, random), previousField);
    for (const entry of cycle) {
      if (days.length === CONFIG.daysPerYear) {
        break;
      }
      days.push(entry);
    }
    previousField = days[days.length - 1].field;
  }
  return days;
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
  return cut.replace(/[\s.,;:!?-]+$/, '') + String.fromCharCode(8230);
}

/**
 * Build the day-file object (the transform's input).
 * @param {object} entry - curated entry.
 * @param {string} story - collapsed Wikipedia extract.
 * @returns {object} day file content.
 */
export function buildDayRecord(entry, story) {
  return {
    qid: entry.qid,
    name: entry.name,
    field: entry.field,
    year: entry.year,
    who: entry.who,
    tex: entry.tex,
    symbols: entry.symbols,
    hook: entry.hook,
    plot: entry.plot,
    story: cutStory(story, CONFIG.storyMaxChars),
    source: {
      wikidata: `${CONFIG.wikidataPage}/${entry.qid}`,
      wiki: `${CONFIG.wikiPage}/${encodeURIComponent(entry.wiki.replace(/ /g, '_'))}`,
    },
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
 * Cache file name for a wiki title.
 * @param {string} title - Wikipedia title.
 * @returns {string} file name.
 */
export function wikiCacheName(title) {
  return `wiki_${encodeURIComponent(title.replace(/ /g, '_'))}.json`;
}

/**
 * Cache file name for a Wikidata item.
 * @param {string} qid - Wikidata id.
 * @returns {string} file name.
 */
export function wikidataCacheName(qid) {
  return `wikidata_${qid}.json`;
}

/**
 * Source of responses: network (optionally cached to disk) or a cache directory (offline).
 * @param {{offlineDir?: string, cacheDir?: string}} options - modes.
 * @returns {{wikidata: function(string[]): Promise<object>, wiki: function(string): Promise<object|null>}}
 *   wikidata(qids) -> { QID: entity } (missing ids absent); wiki(title) -> summary JSON or null (404).
 */
export function makeSource({ offlineDir, cacheDir }) {
  let lastRequest = 0;

  async function fetchText(url) {
    let wait = CONFIG.retryWaitMs;
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const pause = lastRequest + CONFIG.pauseMs - Date.now();
      if (pause > 0) {
        await sleep(pause);
      }
      lastRequest = Date.now();
      let response;
      try {
        response = await fetch(url, { headers: { 'User-Agent': CONFIG.userAgent, Accept: 'application/json' } });
      } catch (error) {
        if (attempt === CONFIG.retries) {
          throw new Error(`network error for ${url}: ${error.message}`);
        }
        await sleep(wait);
        wait *= 2;
        continue;
      }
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
      const retryAfter = Number(response.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : wait);
      wait *= 2;
    }
    return null;
  }

  function save(name, text) {
    if (cacheDir) {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(path.join(cacheDir, name), text);
    }
  }

  function readOffline(name) {
    const file = path.join(offlineDir, name);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  }

  return {
    async wikidata(qids) {
      const entities = {};
      if (offlineDir) {
        qids.forEach((qid) => {
          const cached = readOffline(wikidataCacheName(qid));
          const entity = entityOf(cached, qid);
          if (entity) {
            entities[qid] = entity;
          }
        });
        return entities;
      }
      for (let start = 0; start < qids.length; start += CONFIG.wikidataBatch) {
        const batch = qids.slice(start, start + CONFIG.wikidataBatch);
        const params = new URLSearchParams({
          action: 'wbgetentities', ids: batch.join('|'), props: 'labels|claims|sitelinks', languages: 'en',
          sitefilter: 'enwiki', format: 'json', formatversion: '1',
        });
        const text = await fetchText(`${CONFIG.wikidataApi}?${params}`);
        const parsed = text === null ? {} : JSON.parse(text);
        if (parsed.error) {
          throw new Error(`Wikidata error: ${parsed.error.info || parsed.error.code}`);
        }
        for (const qid of batch) {
          const entity = entityOf(parsed, qid);
          if (entity) {
            entities[qid] = entity;
            save(wikidataCacheName(qid), JSON.stringify({ entities: { [qid]: entity } }));
          }
        }
      }
      return entities;
    },
    async wiki(title) {
      const name = wikiCacheName(title);
      if (offlineDir) {
        return readOffline(name);
      }
      const text = await fetchText(`${CONFIG.wikiSummary}/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=false`);
      if (text === null) {
        return null;
      }
      save(name, text);
      return JSON.parse(text);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {object} options { limit, offlineDir, cacheDir, listFile, outDir }.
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
  options.listFile = options.listFile || path.join(options.outDir, 'equations.json');
  return options;
}

/**
 * Build all day files. Writes nothing if any check fails.
 * @param {object} options - see parseArgs.
 * @returns {Promise<{ok: boolean, errors: string[], warnings: string[], count: number}>} result.
 */
export async function build(options) {
  const list = JSON.parse(fs.readFileSync(options.listFile, 'utf8'));
  if (!Array.isArray(list)) {
    return { ok: false, errors: ['curated list is not an array'], warnings: [], count: 0 };
  }
  const entries = list.slice(0, options.limit);
  const source = makeSource({ offlineDir: options.offlineDir, cacheDir: options.cacheDir });

  const errors = [];
  const warnings = [];
  const seen = new Set();
  entries.forEach((entry) => {
    if (entry && seen.has(entry.qid)) {
      errors.push(`${entry.name} (${entry.qid}): duplicate qid`);
    }
    seen.add(entry && entry.qid);
  });

  const qids = [...seen].filter((qid) => typeof qid === 'string' && /^Q[1-9]\d*$/.test(qid));
  let entities = {};
  try {
    entities = await source.wikidata(qids);
  } catch (error) {
    return { ok: false, errors: [error.message], warnings, count: 0 };
  }

  const good = [];
  for (const entry of entries) {
    const label = `${entry && entry.name} (${entry && entry.qid})`;
    try {
      const wiki = entry && typeof entry.wiki === 'string' && entry.wiki.trim() !== '' ? await source.wiki(entry.wiki) : null;
      const entity = entry ? entities[entry.qid] : undefined;
      const check = checkEntry(entry, { wikidata: entity ? { entities: { [entry.qid]: entity } } : {}, wiki });
      if (!check.ok) {
        errors.push(...check.errors.map((problem) => `${label}: ${problem}`));
        continue;
      }
      const formulas = definingFormulas(entity);
      if (entry.tex_source !== 'curated' && formulas.length > 0 && !formulas.some((f) => f.trim() === entry.tex.trim())) {
        warnings.push(`${label}: tex differs from Wikidata P2534 but tex_source is not "curated"`);
      }
      const record = buildDayRecord(entry, wiki.extract.replace(/\s+/g, ' ').trim());
      const text = JSON.stringify(record);
      const bytes = Buffer.byteLength(text, 'utf8');
      if (bytes > CONFIG.maxDayFileBytes) {
        errors.push(`${label}: day file larger than ${CONFIG.maxDayFileBytes} bytes`);
      } else {
        good.push({ entry, text, field: entry.field });
      }
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors, warnings, count: 0 };
  }
  if (good.length === 0) {
    return { ok: false, errors: ['no equation left to build'], warnings, count: 0 };
  }

  const schedule = seededDays(good, CONFIG.seed);
  const daysDir = path.join(options.outDir, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  const files = schedule.map((item, d) => {
    const date = monthDayOfLeapDay(d + 1);
    return { date, text: withDate(item.text, date) };
  });
  const tooLarge = files.filter((file) => Buffer.byteLength(file.text, 'utf8') > CONFIG.maxDayFileBytes);
  if (tooLarge.length > 0) {
    return { ok: false, errors: tooLarge.map((file) => `${file.date}: day file larger than ${CONFIG.maxDayFileBytes} bytes`), warnings, count: 0 };
  }
  files.forEach((file) => {
    fs.writeFileSync(path.join(daysDir, `${file.date}.json`), file.text + '\n');
  });
  const index = { count: good.length, days: CONFIG.daysPerYear, built: new Date().toISOString().slice(0, 10) };
  fs.writeFileSync(path.join(options.outDir, 'index.json'), JSON.stringify(index) + '\n');
  return { ok: true, errors: [], warnings, count: good.length };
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
  result.warnings.forEach((message) => console.warn(`warning: ${message}`));
  if (!result.ok) {
    console.error(`BUILD FAILED (${result.errors.length} problem(s)):`);
    result.errors.forEach((message) => console.error(`  - ${message}`));
    process.exitCode = 1;
    return;
  }
  console.log(`built ${result.count} equations into ${CONFIG.daysPerYear} day files in ${options.outDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
