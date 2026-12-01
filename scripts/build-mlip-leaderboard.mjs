#!/usr/bin/env node
// Build script for the TRMNL plugin "MLIP Leaderboard" (run by hand or by the weekly Action, never at render time).
// Reads the per-model YAML files of Matbench Discovery (github.com/janosh/matbench-discovery) at one commit,
// computes the combined performance score (CPS) of every active model, runs the checks and writes
// plugins/mlip-leaderboard/data/leaderboard.json. Writes nothing if any check fails.
// Spec: docs/specs/mlip-leaderboard.md
//
// Usage: node scripts/build-mlip-leaderboard.mjs [--cache DIR] [--offline DIR] [--out FILE] [--sha SHA]
//   --cache DIR    save every fetched response to DIR (commit.json, tree.json, the YAMLs at their repo paths)
//   --offline DIR  read from DIR instead of fetching. With DIR/tree.json: a cache written by --cache. Without it:
//                  every *.yml below DIR, read as <family>/<key>.yml (the layout of test/fixtures/).
//   --out FILE     output file (default plugins/mlip-leaderboard/data/leaderboard.json)
//   --sha SHA      build this commit instead of the head of main
// Network: one GitHub API call for the commit (commits/<main or SHA>), one for the tree (git/trees/<sha>?recursive=1),
// then each model YAML raw from raw.githubusercontent.com at that SHA, at most 2 requests per second.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  userAgent: 'trmnl-mlip-leaderboard-build/1.0 (+https://github.com/hbarquanta/trmnl-plugins)',
  repo: 'janosh/matbench-discovery',
  branch: 'main',
  apiBase: 'https://api.github.com',
  rawBase: 'https://raw.githubusercontent.com',
  sourceUrl: 'https://github.com/janosh/matbench-discovery',
  // One model per file: matbench_discovery/models/<family>/<key>.yml (deeper files are hyperparameter configs).
  modelPathPattern: /^matbench_discovery\/models\/([^/]+)\/([^/]+)\.yml$/,
  pauseMs: 500, // milliseconds between two requests (at most 2 requests per second, sequential)
  retries: 3, // extra attempts after HTTP 429 / 5xx or a network error
  retryWaitMs: 5000, // milliseconds before a retry (doubled each time)
  keptLifecycles: ['active'], // a model without a lifecycle field is kept as well
  // CPS = sum of weight * score; the weights sum to 1 (site: site/src/lib/combined-scores.svelte.ts).
  cpsWeights: { f1: 0.5, rmsdAuc: 0.1, kappa: 0.4 },
  kappaMax: 2, // kappa_SRME is clipped to 0..kappaMax and scored as 1 - kappa / kappaMax (dimensionless)
  // YAML key of kappa_SRME, built from its code point so the source stays ASCII (954 = Greek small kappa).
  kappaKey: String.fromCharCode(954) + '_SRME',
  decimals: { cps: 5, f1: 3, rmsd_auc: 3, ksrme: 3 }, // rounding of the output fields
  trainMaxSets: 3, // training sets named in `train`; more are counted as "+N"
  nameMaxChars: 40, // characters of a model name
  minComplete: 20, // the build fails below this many complete models
  maxOutputBytes: 12000, // bytes of the output file (spec: at most 12 kB)
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = path.join(REPO_DIR, 'plugins', 'mlip-leaderboard', 'data', 'leaderboard.json');
const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Combined performance score of Matbench Discovery:
 * CPS = 0.5 * F1 + 0.1 * rmsd_auc + 0.4 * (1 - min(max(kSRME, 0), 2) / 2).
 * Accepts positional numbers or one object { f1, rmsd_auc, ksrme }.
 * @param {number|object} f1 - F1 score on the unique prototypes (fraction 0..1), or the object form.
 * @param {number} [rmsdAuc] - area under the RMSD curve of the relaxed structures (fraction 0..1).
 * @param {number} [kappaSrme] - symmetric relative mean error of the thermal conductivity (dimensionless, 0..2).
 * @returns {number|null} CPS (dimensionless, 0..1 for valid inputs), or null if any input is missing or not finite.
 */
export function computeCps(f1, rmsdAuc, kappaSrme) {
  let values = [f1, rmsdAuc, kappaSrme];
  if (f1 !== null && typeof f1 === 'object') {
    values = [f1.f1, f1.rmsd_auc, f1.ksrme];
  }
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return null;
  }
  const [f1Value, rmsdValue, kappaValue] = values;
  // Same rule as the live site (combined-scores.svelte.ts): a metric outside its valid range gives no score.
  if (f1Value < 0 || f1Value > 1 || rmsdValue < 0 || rmsdValue > 1 || kappaValue < 0 || kappaValue > CONFIG.kappaMax) {
    return null;
  }
  const weights = CONFIG.cpsWeights;
  return weights.f1 * f1Value + weights.rmsdAuc * rmsdValue + weights.kappa * (1 - kappaValue / CONFIG.kappaMax);
}

/**
 * Parse one model YAML into the normalised record of the leaderboard.
 * @param {string} yamlText - the YAML file text.
 * @param {string} [family] - the model family (folder name under models/); default: the key up to its first "-".
 * @returns {object|null} { key, name, family, lifecycle, cps, f1, rmsd_auc, ksrme, params, open, added, train }
 *   with cps/f1/rmsd_auc/ksrme rounded numbers or null, params an integer (count of parameters) or null,
 *   added "YYYY-MM-DD" or null, train a short string ("MPtrj, sAlex") or null, lifecycle a string or null.
 *   null if the text is not a model file (no model_key or model_name).
 * @throws {Error} if the text is not valid YAML.
 */
export function loadModel(yamlText, family) {
  const doc = yaml.load(String(yamlText));
  if (!isObject(doc)) {
    return null;
  }
  const key = textOrNull(doc.model_key);
  const name = textOrNull(doc.model_name);
  if (key === null || name === null) {
    return null;
  }
  const metrics = isObject(doc.metrics) ? doc.metrics : {};
  const f1 = numberAt(metrics, ['discovery', 'unique_prototypes', 'F1']);
  const rmsdAuc = numberAt(metrics, ['geo_opt', 'rmsd_auc']);
  const ksrme = numberAt(metrics, ['phonons', 'kappa_103', CONFIG.kappaKey]);
  const cps = computeCps(f1, rmsdAuc, ksrme);
  const params = Number(doc.model_params);
  return {
    key,
    name: name.length > CONFIG.nameMaxChars ? name.slice(0, CONFIG.nameMaxChars) : name,
    family: typeof family === 'string' && family !== '' ? family : key.split('-')[0],
    lifecycle: textOrNull(doc.lifecycle),
    cps: roundOrNull(cps, CONFIG.decimals.cps),
    f1: roundOrNull(f1, CONFIG.decimals.f1),
    rmsd_auc: roundOrNull(rmsdAuc, CONFIG.decimals.rmsd_auc),
    ksrme: roundOrNull(ksrme, CONFIG.decimals.ksrme),
    params: Number.isFinite(params) && params > 0 && doc.model_params !== null ? Math.round(params) : null,
    open: textOrNull(doc.openness),
    added: dateOrNull(isObject(doc.dates) ? doc.dates.benchmark_added : undefined),
    train: trainList(doc.training_sets),
  };
}

/**
 * Whether a model counts: lifecycle "active" or no lifecycle field.
 * @param {object} model - normalised model (see loadModel).
 * @returns {boolean} true if the model is kept.
 */
export function isKept(model) {
  return model.lifecycle === null || model.lifecycle === undefined || CONFIG.keptLifecycles.includes(model.lifecycle);
}

/**
 * Assemble the leaderboard file from normalised models (kept ones only; complete ones listed, best CPS first).
 * @param {object[]} models - normalised models (see loadModel).
 * @param {{sha: string, built: string}} meta - source commit SHA and data date (YYYY-MM-DD).
 * @returns {object} { meta: { source, sha, built, n_models, n_complete }, models: [...] }.
 */
export function buildLeaderboard(models, meta) {
  const kept = models.filter(isKept);
  const complete = kept
    .filter((model) => model.cps !== null)
    .sort((a, b) => b.cps - a.cps || a.name.localeCompare(b.name))
    .map((model) => ({
      key: model.key, name: model.name, family: model.family, cps: model.cps, f1: model.f1,
      rmsd_auc: model.rmsd_auc, ksrme: model.ksrme, params: model.params, open: model.open, added: model.added,
      train: model.train,
    }));
  return {
    meta: { source: CONFIG.sourceUrl, sha: meta.sha, built: meta.built, n_models: kept.length, n_complete: complete.length },
    models: complete,
  };
}

/**
 * The build checks: every CPS in 0..1, at least CONFIG.minComplete complete models, models sorted by CPS,
 * file within CONFIG.maxOutputBytes.
 * @param {object} leaderboard - output of buildLeaderboard.
 * @returns {{ok: boolean, errors: string[], bytes: number}} result; bytes = size of the file text in UTF-8.
 */
export function checkBuild(leaderboard) {
  const errors = [];
  const models = leaderboard && Array.isArray(leaderboard.models) ? leaderboard.models : null;
  if (models === null) {
    return { ok: false, errors: ['no models array'], bytes: 0 };
  }
  models.forEach((model) => {
    if (typeof model.cps !== 'number' || !(model.cps >= 0 && model.cps <= 1)) {
      errors.push(`${model.key}: CPS ${model.cps} outside 0..1`);
    }
  });
  for (let i = 1; i < models.length; i += 1) {
    if (models[i].cps > models[i - 1].cps) {
      errors.push(`models not sorted by CPS at ${models[i].key}`);
      break;
    }
  }
  if (models.length < CONFIG.minComplete) {
    errors.push(`only ${models.length} complete models (need at least ${CONFIG.minComplete})`);
  }
  const bytes = Buffer.byteLength(fileText(leaderboard), 'utf8');
  if (bytes > CONFIG.maxOutputBytes) {
    errors.push(`output is ${bytes} bytes (limit ${CONFIG.maxOutputBytes})`);
  }
  return { ok: errors.length === 0, errors, bytes };
}

/**
 * Text of the output file (compact JSON plus a newline).
 * @param {object} leaderboard - output of buildLeaderboard.
 * @returns {string} file text.
 */
export function fileText(leaderboard) {
  return JSON.stringify(leaderboard) + '\n';
}

/**
 * @param {*} value - anything.
 * @returns {boolean} true for non-null, non-array objects.
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {*} value - anything.
 * @returns {string|null} trimmed non-empty string, else null.
 */
function textOrNull(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }
  const text = String(value).trim();
  return text === '' ? null : text;
}

/**
 * Finite number at a path of nested objects.
 * @param {object} root - start object.
 * @param {string[]} keys - path.
 * @returns {number|null} the number, or null if absent or not a finite number.
 */
function numberAt(root, keys) {
  let node = root;
  for (const key of keys) {
    if (!isObject(node)) {
      return null;
    }
    node = node[key];
  }
  return typeof node === 'number' && Number.isFinite(node) ? node : null;
}

/**
 * @param {number|null} value - number or null.
 * @param {number} decimals - decimals kept.
 * @returns {number|null} rounded number, or null.
 */
function roundOrNull(value, decimals) {
  if (value === null) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * A YAML date (string or js-yaml Date) as YYYY-MM-DD.
 * @param {*} value - date value.
 * @returns {string|null} date string, or null.
 */
function dateOrNull(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  return null;
}

/**
 * Short list of training sets: the first CONFIG.trainMaxSets names joined by ", ", plus "+N" for the rest.
 * @param {*} sets - training_sets field (list of names, or one name).
 * @returns {string|null} e.g. "OMat24, sAlex, MPtrj", or null if none.
 */
function trainList(sets) {
  const names = (Array.isArray(sets) ? sets : [sets]).map(textOrNull).filter((name) => name !== null);
  if (names.length === 0) {
    return null;
  }
  const shown = names.slice(0, CONFIG.trainMaxSets).join(', ');
  const rest = names.length - CONFIG.trainMaxSets;
  return rest > 0 ? `${shown} +${rest}` : shown;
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
 * Network source with optional cache: fetchText(url) with pause, retries and the User-Agent.
 * @param {string|null} cacheDir - directory to save responses to, or null.
 * @returns {{text: function(string, string): Promise<string>}} text(url, cacheName) -> body (throws on failure).
 */
function makeNetwork(cacheDir) {
  let lastRequest = 0;
  async function text(url, cacheName) {
    let wait = CONFIG.retryWaitMs;
    for (let attempt = 0; attempt <= CONFIG.retries; attempt += 1) {
      const pause = lastRequest + CONFIG.pauseMs - Date.now();
      if (pause > 0) {
        await sleep(pause);
      }
      lastRequest = Date.now();
      let response;
      try {
        response = await fetch(url, { headers: { 'User-Agent': CONFIG.userAgent } });
      } catch (error) {
        if (attempt === CONFIG.retries) {
          throw new Error(`network error for ${url}: ${error.message}`);
        }
        await sleep(wait);
        wait *= 2;
        continue;
      }
      if (response.ok) {
        const body = await response.text();
        if (cacheDir) {
          const file = path.join(cacheDir, cacheName);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, body);
        }
        return body;
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === CONFIG.retries) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      const retryAfter = Number(response.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : wait);
      wait *= 2;
    }
    throw new Error(`no response for ${url}`);
  }
  return { text };
}

/**
 * Model files of a git tree (API response of git/trees/<sha>?recursive=1).
 * @param {object} tree - parsed tree response.
 * @returns {{path: string, family: string}[]} model YAML paths with their family, sorted by path.
 */
export function modelPaths(tree) {
  const entries = tree && Array.isArray(tree.tree) ? tree.tree : [];
  return entries
    .filter((entry) => entry.type === 'blob' && CONFIG.modelPathPattern.test(entry.path))
    .map((entry) => ({ path: entry.path, family: CONFIG.modelPathPattern.exec(entry.path)[1] }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Every *.yml below a directory, read as <family>/<key>.yml (family = parent folder name).
 * @param {string} dir - directory.
 * @returns {{file: string, family: string}[]} files sorted by path.
 */
function localYamls(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.yml')) {
        found.push({ file: full, family: path.basename(current) });
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * Collect the YAML texts and the commit facts, online or offline.
 * @param {object} options - see parseArgs.
 * @returns {Promise<{sha: string, built: string, files: {name: string, family: string, text: string}[]}>}
 *   built = commit date (YYYY-MM-DD) of the data, else today (UTC).
 */
async function collect(options) {
  const today = new Date().toISOString().slice(0, 10);
  if (options.offlineDir) {
    const dir = options.offlineDir;
    const readJson = (name) => {
      const file = path.join(dir, name);
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    };
    const commit = readJson('commit.json');
    const tree = readJson('tree.json');
    const sha = options.sha || (commit && commit.sha) || (tree && tree.sha) || 'offline';
    const built = commitDate(commit) || today;
    if (tree) {
      const files = modelPaths(tree).map((item) => ({
        name: item.path, family: item.family, text: fs.readFileSync(path.join(dir, item.path), 'utf8'),
      }));
      return { sha, built, files };
    }
    const files = localYamls(dir).map((item) => ({
      name: path.relative(dir, item.file), family: item.family, text: fs.readFileSync(item.file, 'utf8'),
    }));
    return { sha, built, files };
  }
  const network = makeNetwork(options.cacheDir);
  const ref = options.sha || CONFIG.branch;
  const commit = JSON.parse(await network.text(`${CONFIG.apiBase}/repos/${CONFIG.repo}/commits/${ref}`, 'commit.json'));
  const sha = commit.sha;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('the commit response has no SHA');
  }
  const tree = JSON.parse(await network.text(
    `${CONFIG.apiBase}/repos/${CONFIG.repo}/git/trees/${sha}?recursive=1`, 'tree.json'));
  if (tree.truncated) {
    throw new Error('the git tree is truncated (too many files for one API call)');
  }
  const files = [];
  for (const item of modelPaths(tree)) {
    const text = await network.text(`${CONFIG.rawBase}/${CONFIG.repo}/${sha}/${item.path}`, item.path);
    files.push({ name: item.path, family: item.family, text });
  }
  return { sha, built: commitDate(commit) || today, files };
}

/**
 * Committer date of a commit API response.
 * @param {object|null} commit - parsed response of commits/<ref>.
 * @returns {string|null} YYYY-MM-DD, or null.
 */
function commitDate(commit) {
  const date = commit && commit.commit && commit.commit.committer && commit.commit.committer.date;
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : null;
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

/**
 * Parse the command line.
 * @param {string[]} argv - arguments after the script name.
 * @returns {object} options { cacheDir, offlineDir, outFile, sha }.
 */
export function parseArgs(argv) {
  const options = { cacheDir: null, offlineDir: null, outFile: DEFAULT_OUT, sha: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (['--cache', '--offline', '--out', '--sha'].includes(arg) && (value === undefined || value.startsWith('--'))) {
      throw new Error(`${arg} needs a value`);
    }
    if (arg === '--cache') {
      options.cacheDir = path.resolve(argv[++i]);
    } else if (arg === '--offline') {
      options.offlineDir = path.resolve(argv[++i]);
    } else if (arg === '--out') {
      options.outFile = path.resolve(argv[++i]);
    } else if (arg === '--sha') {
      options.sha = argv[++i];
      if (!/^[0-9a-f]{7,40}$/.test(options.sha)) {
        throw new Error('--sha needs a hexadecimal commit SHA');
      }
    } else {
      throw new Error(`unknown option ${arg}`);
    }
  }
  return options;
}

/**
 * Build the leaderboard file. Writes nothing if any check fails.
 * @param {object} options - see parseArgs.
 * @returns {Promise<{ok: boolean, errors: string[], warnings: string[], leaderboard: object|null, bytes: number}>}
 */
export async function build(options) {
  const warnings = [];
  let collected;
  try {
    collected = await collect(options);
  } catch (error) {
    return { ok: false, errors: [error.message], warnings, leaderboard: null, bytes: 0 };
  }
  const models = [];
  for (const file of collected.files) {
    try {
      const model = loadModel(file.text, file.family);
      if (model === null) {
        warnings.push(`${file.name}: not a model file (no model_key or model_name), skipped`);
      } else {
        models.push(model);
      }
    } catch (error) {
      warnings.push(`${file.name}: YAML does not parse (${String(error.message).split('\n')[0]}), skipped`);
    }
  }
  const leaderboard = buildLeaderboard(models, { sha: collected.sha, built: collected.built });
  const check = checkBuild(leaderboard);
  if (!check.ok) {
    return { ok: false, errors: check.errors, warnings, leaderboard, bytes: check.bytes };
  }
  fs.mkdirSync(path.dirname(options.outFile), { recursive: true });
  fs.writeFileSync(options.outFile, fileText(leaderboard));
  return { ok: true, errors: [], warnings, leaderboard, bytes: check.bytes };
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
  const meta = result.leaderboard.meta;
  console.log(`built ${meta.n_complete} complete of ${meta.n_models} models (${result.bytes} bytes, `
    + `commit ${meta.sha.slice(0, 7)}, data ${meta.built}) into ${options.outFile}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
