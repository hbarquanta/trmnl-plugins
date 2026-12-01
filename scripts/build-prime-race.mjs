#!/usr/bin/env node
// Build script for the TRMNL plugin "Number of the Day": Chebyshev's prime race (run by hand, once).
// Sieves the primes below the limit, counts primes of the form 4k+1 and 4k+3, and writes
// data/prime-race.json: the lead of 4k+3 over 4k+1 at evenly spaced sample points, the first prime at which
// 4k+1 leads, and the number of primes at which 4k+1 leads.
// Spec: docs/specs/number-of-the-day.md
//
// Usage: node scripts/build-prime-race.mjs [--limit N] [--points K] [--out FILE]
//   --limit N   sieve bound, exclusive (default 10,000,000)
//   --points K  sample points (default 200)
//   --out FILE  output file (default plugins/number-of-the-day/data/prime-race.json)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
export const CONFIG = {
  limit: 10000000, // primes p < limit are counted
  points: 200, // sample points x = limit * k / points, k = 1..points
  maxFileBytes: 4000, // bytes of the output file
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = path.join(REPO_DIR, 'plugins', 'number-of-the-day', 'data', 'prime-race.json');

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Sieve of Eratosthenes.
 * @param {number} limit - exclusive bound.
 * @returns {Uint8Array} flags[i] = 1 if i is prime, for 0 <= i < limit.
 */
export function sieve(limit) {
  const flags = new Uint8Array(limit).fill(1);
  flags[0] = 0;
  if (limit > 1) {
    flags[1] = 0;
  }
  for (let p = 2; p * p < limit; p += 1) {
    if (flags[p]) {
      for (let multiple = p * p; multiple < limit; multiple += p) {
        flags[multiple] = 0;
      }
    }
  }
  return flags;
}

/**
 * Run the race 4k+3 against 4k+1.
 * @param {number} limit - exclusive bound for the primes.
 * @param {number} points - number of evenly spaced sample points.
 * @returns {{points: Array<[number, number]>, first_lead: number, lead_count: number}}
 *   points [x, pi(x;4,3) - pi(x;4,1)] at x = limit*k/points (k = 1..points, primes p <= x counted, x < limit for
 *   the last point means p < limit); first_lead = first prime p after which pi(p;4,1) > pi(p;4,3) (0 if never);
 *   lead_count = number of primes p < limit at which pi(p;4,1) > pi(p;4,3), counts taken including p.
 */
export function primeRace(limit, points) {
  const flags = sieve(limit);
  const samples = [];
  for (let k = 1; k <= points; k += 1) {
    samples.push(Math.round((limit * k) / points));
  }
  let countOne = 0; // primes 4k+1 so far
  let countThree = 0; // primes 4k+3 so far
  let firstLead = 0;
  let leadCount = 0;
  let sampleIndex = 0;
  const result = [];
  for (let x = 2; x < limit; x += 1) {
    if (flags[x]) {
      if (x % 4 === 1) {
        countOne += 1;
      } else if (x % 4 === 3) {
        countThree += 1;
      }
      if (countOne > countThree) {
        leadCount += 1;
        if (firstLead === 0) {
          firstLead = x;
        }
      }
    }
    while (sampleIndex < samples.length && samples[sampleIndex] === x) {
      result.push([x, countThree - countOne]);
      sampleIndex += 1;
    }
  }
  // Sample points at or beyond the last integer below the limit.
  while (sampleIndex < samples.length) {
    result.push([samples[sampleIndex], countThree - countOne]);
    sampleIndex += 1;
  }
  return { points: result, first_lead: firstLead, lead_count: leadCount };
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

/**
 * Parse command-line arguments.
 * @param {string[]} argv - arguments after the script name.
 * @returns {{limit: number, points: number, out: string}} options.
 */
export function parseArgs(argv) {
  const options = { limit: CONFIG.limit, points: CONFIG.points, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit') {
      options.limit = Number(argv[++i]);
    } else if (arg === '--points') {
      options.points = Number(argv[++i]);
    } else if (arg === '--out') {
      options.out = path.resolve(argv[++i]);
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return options;
}

/**
 * Command-line entry point.
 * @returns {void} sets process.exitCode.
 */
function main() {
  const options = parseArgs(process.argv.slice(2));
  const race = primeRace(options.limit, options.points);
  const file = { limit: options.limit, ...race };
  const text = JSON.stringify(file);
  if (Buffer.byteLength(text, 'utf8') > CONFIG.maxFileBytes) {
    console.error(`BUILD FAILED: ${Buffer.byteLength(text, 'utf8')} bytes > ${CONFIG.maxFileBytes}`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, text + '\n');
  console.log(`first_lead ${race.first_lead}, lead_count ${race.lead_count}, ${race.points.length} points, `
    + `${Buffer.byteLength(text, 'utf8')} bytes -> ${options.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
