// Transform for the TRMNL plugin "Number of the Day" (version 2).
// Input: IDX_0 = the day file of today's UTC date, IDX_1 = the day file of tomorrow's UTC date
// (data/days/MM-DD.json; each a parsed object, { data: "<json text>" } or missing), plus trmnl.user.time_zone_iana.
// Output: the day whose date is the local date, its text fields and a computed plot (Ulam spiral, digit histogram,
// continued-fraction ladder or factor tree) in box units, at most 4500 bytes as JSON.
// Spec: docs/specs/number-of-the-day.md

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
const CONFIG = {
  failureMessage: 'No number today',
  defaultZone: 'Europe/Vienna', // IANA zone when trmnl.user.time_zone_iana is missing or invalid
  maxOutputBytes: 4500, // bytes of JSON.stringify(output) in UTF-8
  hookMaxChars: 90,
  storyMaxChars: 260, // characters; the ellipsis counts
  storyShrinkStepChars: 40, // characters; story limit reduction if the output is too large
  storyMinChars: 100,
  maxFacts: 3,
  factMaxChars: 40, // characters per fact label or value
  ellipsis: String.fromCharCode(8230), // horizontal ellipsis
  middot: String.fromCharCode(183),
  times: String.fromCharCode(215), // multiplication sign
  // Ulam spiral: integers 1..ulamMax; side = smallest odd number >= sqrt(n), at least ulamMinSide (cells).
  ulamMax: 10000,
  ulamMinSide: 21,
  ulamAlphabet: '0123456789abcdefghijklmnopqrstuv', // base 32: one character = 5 cells, leftmost cell = 16
  // Digit histogram in a 1000 x 800 box (box units, y down).
  digits: { boxWidth: 1000, base: 690, maxBar: 560, barWidth: 70, pitch: 100 },
  // Continued-fraction ladder in a 1000 x 1000 box.
  cf: { maxTerms: 7, minTerms: 2, maxInputTerms: 60, box: 1000, pad: 20, maxConvergents: 5, maxDenominator: 1e9,
    digitEm: 0.62, plusEm: 1.4, gapEm: 0.25 }, // text widths in em (house font, estimated)
  // Factor tree in a 1000 x 800 box.
  tree: { max: 1e12, box: [1000, 800], pad: 30, maxFont: 64, digitEm: 0.62, edgeGapEm: 0.75, leafMinEm: 0.8,
    leafPadEm: 0.35 }, // label widths in em (house font, estimated); leaf circle radius in em
  // Credit names by source host (host without "www.").
  sourceNames: [
    ['wikipedia.org', 'Wikipedia', true], // [host suffix, shown name, CC BY-SA]
    ['oeis.org', 'OEIS', true],
    ['physics.nist.gov', 'NIST CODATA', false],
    ['nist.gov', 'NIST', false],
    ['mathworld.wolfram.com', 'MathWorld', false],
  ],
  months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'],
};

// Days in each month of a leap year (02-29 is a valid date of the list).
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ---------------------------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------------------------

/**
 * Entry point called by TRMNL.
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }; any part may be missing.
 * @returns {object} merge variables for the Liquid markup.
 */
function run(input) {
  return transform(input, new Date());
}

/**
 * Pick the day for the local date and turn it into merge variables. Never throws.
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }; IDX_k is a day file object,
 *   { data: "<json text>" | object } or missing.
 * @param {Date} [now] - the current instant.
 * @returns {object} { ok: true, date_label, value_tex, value_plain, name, kind, hook, facts: [[label, value]],
 *   story, plot: {...} | null, credit } or { ok: false, message }.
 */
function transform(input, now = new Date()) {
  try {
    const safe = isObject(input) ? input : {};
    const user = isObject(safe.trmnl) && isObject(safe.trmnl.user) ? safe.trmnl.user : {};
    const local = localMonthDay(now, user.time_zone_iana);
    const day = pickDay([unwrap(safe.IDX_0), unwrap(safe.IDX_1)], local);
    if (day === null) {
      return failureOutput();
    }
    return buildOutput(day);
  } catch (error) {
    return failureOutput();
  }
}

/**
 * Choose the day file whose date equals the local date; if none does, the one closest to it (days on a
 * leap-year circle, a tie goes to the first); a missing or invalid file is skipped. Never throws.
 * @param {Array<object|null>} days - candidate day files in input order (IDX_0, IDX_1).
 * @param {string} localDate - local date "MM-DD".
 * @returns {object|null} the chosen day file, or null if no candidate has a valid date and a value.
 */
function pickDay(days, localDate) {
  try {
    const target = dayIndex(localDate);
    let best = null;
    let bestDistance = Infinity;
    (Array.isArray(days) ? days : []).forEach((day) => {
      if (!isObject(day) || textOf(day.value_tex).trim() === '' || textOf(day.name).trim() === '') {
        return;
      }
      const index = dayIndex(day.date);
      if (index < 0) {
        return;
      }
      let distance = 0;
      if (target >= 0) {
        const raw = Math.abs(index - target);
        distance = Math.min(raw, 366 - raw);
      }
      if (distance < bestDistance) {
        best = day;
        bestDistance = distance;
      }
    });
    return best;
  } catch (error) {
    return null;
  }
}

/**
 * Prime cells of a square Ulam spiral that contains n: 1 in the centre cell, 2 to its right, then
 * counter-clockwise on screen (3 above 2, 4 above 1, 5 left of 4, ...). Cells are (x, y) with x to the right
 * and y downwards, 0-based. Never throws.
 * @param {number} n - positive integer, at most CONFIG.ulamMax.
 * @returns {{side: number, rows: string[], mark: number[], primes: number}|null} side = smallest odd number with
 *   side^2 >= n (at least CONFIG.ulamMinSide), in cells; rows = one string per row y, each character a base-32
 *   digit (CONFIG.ulamAlphabet) for 5 cells, the leftmost cell the highest bit (16), a set bit = prime;
 *   mark = [x, y] of n; primes = number of prime cells. null when n is not an integer in 1..ulamMax.
 */
function ulamCells(n) {
  try {
    if (!Number.isInteger(n) || n < 1 || n > CONFIG.ulamMax) {
      return null;
    }
    let side = Math.ceil(Math.sqrt(n));
    if (side % 2 === 0) {
      side += 1;
    }
    side = Math.max(side, CONFIG.ulamMinSide);
    const last = side * side;
    const composite = sieve(last);
    const grid = [];
    for (let y = 0; y < side; y += 1) {
      grid.push(new Array(side).fill(0));
    }
    const steps = [[1, 0], [0, -1], [-1, 0], [0, 1]]; // right, up, left, down on screen
    const centre = (side - 1) / 2;
    let x = centre;
    let y = centre;
    let direction = 0;
    let runLength = 1;
    let stepsInRun = 0;
    let turnsAtThisLength = 0;
    let mark = [centre, centre];
    let primes = 0;
    for (let value = 1; value <= last; value += 1) {
      if (value === n) {
        mark = [x, y];
      }
      if (value >= 2 && !composite[value]) {
        grid[y][x] = 1;
        primes += 1;
      }
      x += steps[direction][0];
      y += steps[direction][1];
      stepsInRun += 1;
      if (stepsInRun === runLength) {
        stepsInRun = 0;
        direction = (direction + 1) % 4;
        turnsAtThisLength += 1;
        if (turnsAtThisLength === 2) {
          turnsAtThisLength = 0;
          runLength += 1;
        }
      }
    }
    const rows = grid.map((row) => {
      let text = '';
      for (let start = 0; start < side; start += 5) {
        let value = 0;
        for (let bit = 0; bit < 5; bit += 1) {
          value = value * 2 + (row[start + bit] === 1 ? 1 : 0);
        }
        text += CONFIG.ulamAlphabet[value];
      }
      return text;
    });
    return { side, rows, mark, primes };
  } catch (error) {
    return null;
  }
}

/**
 * How often each decimal digit occurs in a digit string. Never throws.
 * @param {string} digits - the number's digits as given by the entry; characters other than 0-9 (point, spaces)
 *   are ignored.
 * @returns {{counts: number[], length: number}} counts[d] = occurrences of digit d (d = 0..9); length = number of
 *   digit characters counted. A non-string gives ten zeros and length 0.
 */
function digitCounts(digits) {
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let length = 0;
  try {
    if (typeof digits !== 'string') {
      return { counts, length };
    }
    for (const character of digits) {
      const code = character.charCodeAt(0) - 48;
      if (code >= 0 && code <= 9) {
        counts[code] += 1;
        length += 1;
      }
    }
  } catch (error) {
    // keep what was counted
  }
  return { counts, length };
}

/**
 * Prime factorisation of an integer as a tree: each inner node splits into its divisor closest to (and at most)
 * the square root and the cofactor; a prime power is a leaf, except at the root, where p^k (k >= 2) splits into
 * p and p^(k-1). Never throws.
 * @param {number} n - integer in 2..CONFIG.tree.max (10^12).
 * @returns {{value: number, base: number, exp: number, children: object[]}|null} tree nodes; a leaf has
 *   base = its prime, exp = its power, children = []; an inner node has base = value, exp = 1 and two children
 *   (smaller first). A prime n is a single leaf. null when n is out of range or not an integer.
 */
function factorTree(n) {
  try {
    if (!Number.isInteger(n) || n < 2 || n > CONFIG.tree.max) {
      return null;
    }
    return treeNode(n, primeFactors(n), true);
  } catch (error) {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------------------------

/**
 * Assemble the output within the size budget (may throw; transform() catches).
 * Stages: full story; shorter story (down to storyMinChars); no plot; failure.
 * @param {object} day - the chosen day file.
 * @returns {object} output object.
 */
function buildOutput(day) {
  const fits = (output) => utf8Bytes(JSON.stringify(output)) <= CONFIG.maxOutputBytes;
  const plot = computePlot(day);
  const story = collapse(textOf(day.story));
  let limit = CONFIG.storyMaxChars;
  let output = assemble(day, shorten(story, limit), plot);
  while (!fits(output) && limit > CONFIG.storyMinChars) {
    limit = Math.max(CONFIG.storyMinChars, limit - CONFIG.storyShrinkStepChars);
    output = assemble(day, shorten(story, limit), plot);
  }
  if (!fits(output)) {
    output = assemble(day, shorten(story, limit), null);
  }
  return fits(output) ? output : failureOutput();
}

/**
 * Combine the fields into the output object (key order as in the spec).
 * @param {object} day - day file.
 * @param {string} story - shortened story.
 * @param {object|null} plot - computed plot.
 * @returns {object} output object.
 */
function assemble(day, story, plot) {
  const facts = (Array.isArray(day.facts) ? day.facts : [])
    .filter((pair) => Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string')
    .slice(0, CONFIG.maxFacts)
    .map((pair) => [shorten(collapse(pair[0]), CONFIG.factMaxChars), shorten(collapse(pair[1]), CONFIG.factMaxChars)]);
  return {
    ok: true,
    date_label: dateLabel(day.date),
    value_tex: textOf(day.value_tex).trim(),
    value_plain: collapse(textOf(day.value_plain)),
    name: collapse(textOf(day.name)),
    kind: collapse(textOf(day.kind)),
    hook: shorten(collapse(textOf(day.hook)), CONFIG.hookMaxChars),
    facts,
    story,
    plot,
    credit: creditOf(day.sources),
  };
}

/**
 * Output when no number can be shown.
 * @returns {{ok: boolean, message: string}} failure object.
 */
function failureOutput() {
  return { ok: false, message: CONFIG.failureMessage };
}

/**
 * Read one polled file: the object itself, or its `data` member (JSON text or object).
 * @param {*} value - IDX_k of the input.
 * @returns {object|null} day file object or null.
 */
function unwrap(value) {
  try {
    if (!isObject(value)) {
      return null;
    }
    if (typeof value.data === 'string') {
      const parsed = JSON.parse(value.data);
      return isObject(parsed) ? parsed : null;
    }
    if (isObject(value.data)) {
      return value.data;
    }
    return value;
  } catch (error) {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Plots
// ---------------------------------------------------------------------------------------------

/**
 * Compute the entry's plot hint (may throw; the caller catches).
 * @param {object} day - day file with plot = "ulam" | "digits" | "continued_fraction" | "factor_tree" | "none".
 * @returns {object|null} plot object with `type` and `caption`, or null (no hint, "none", or not computable).
 */
function computePlot(day) {
  const hint = textOf(day.plot);
  if (hint === 'ulam') {
    return ulamPlot(integerOf(day.value_plain));
  }
  if (hint === 'digits') {
    return digitsPlot(day.digits);
  }
  if (hint === 'continued_fraction') {
    return cfPlot(day.cf);
  }
  if (hint === 'factor_tree') {
    return treePlot(integerOf(day.value_plain));
  }
  return null;
}

/**
 * Ulam spiral plot (viewBox 0 0 side side, one unit per cell).
 * @param {number|null} n - the integer.
 * @returns {object|null} { type: "ulam", side, rows, mark, caption } or null.
 */
function ulamPlot(n) {
  const spiral = ulamCells(n);
  if (spiral === null) {
    return null;
  }
  const last = spiral.side * spiral.side;
  return {
    type: 'ulam',
    side: spiral.side,
    rows: spiral.rows,
    mark: spiral.mark,
    caption: 'Primes up to ' + groupDigits(last) + ' on a square spiral; ' + groupDigits(n) + ' is ringed',
  };
}

/**
 * Digit histogram (1000 x 800 box): one bar per digit 0-9, heights scaled so the largest count is maxBar.
 * @param {*} digits - the entry's digit string.
 * @returns {object|null} { type: "digits", length, base, bars: [[x, top, height, count, digit]], mean_y, caption }
 *   (box units, integers; mean_y = the top of a bar with the equal share length / 10) or null without digits.
 */
function digitsPlot(digits) {
  const { counts, length } = digitCounts(digits);
  if (length < 10) {
    return null;
  }
  const geometry = CONFIG.digits;
  const largest = Math.max(...counts);
  const scale = geometry.maxBar / largest; // box units per occurrence
  const offset = (geometry.boxWidth - 10 * geometry.pitch) / 2 + (geometry.pitch - geometry.barWidth) / 2;
  const bars = counts.map((count, digit) => {
    const height = Math.round(count * scale);
    return [Math.round(offset + digit * geometry.pitch), geometry.base - height, height, count, digit];
  });
  return {
    type: 'digits',
    length,
    base: geometry.base,
    bars,
    mean_y: Math.round(geometry.base - (length / 10) * scale),
    caption: 'Each digit in the first ' + groupDigits(length) + ' decimal places; dashed: an equal share',
  };
}

/**
 * Continued-fraction ladder (1000 x 1000 box) from the entry's terms [a0; a1, a2, ...]; nothing is computed
 * beyond the terms the entry gives. Row k shows "a_k +" right-aligned against the start of fraction bar k, the
 * numerator 1 centred above the bar; row k+1 (the denominator) starts under the start of bar k.
 * @param {*} terms - the entry's cf array (a0 any integer, a_k >= 1 for k >= 1), the leading terms of an infinite
 *   continued fraction.
 * @returns {object|null} { type: "continued_fraction", terms: number[] (shown), font, rows: [[textX, y, term]],
 *   bars: [[x1, x2, y]], ones: [[x, y]], dots: [x, y], convergents: string[], caption } (box units, integers)
 *   or null when the terms are invalid.
 */
function cfPlot(terms) {
  if (!Array.isArray(terms) || terms.length < CONFIG.cf.minTerms || terms.length > CONFIG.cf.maxInputTerms) {
    return null;
  }
  const valid = terms.every((a, k) => Number.isSafeInteger(a) && (k === 0 || a >= 1));
  if (!valid) {
    return null;
  }
  const geometry = CONFIG.cf;
  const shown = terms.slice(0, geometry.maxTerms);
  const count = shown.length;
  const inner = geometry.box - 2 * geometry.pad;
  // Text widths in em: "a_k +" for every row; the last row is "a_n + ..." (dots after the plus).
  const widthEm = (a) => String(a).length * geometry.digitEm + geometry.plusEm;
  // Horizontal extent in em: indents of all rows plus the last row's dots (3 em) and a minimum bar (3 em).
  let indentEm = 0;
  shown.forEach((a) => {
    indentEm += widthEm(a) + geometry.gapEm;
  });
  const totalEm = indentEm + 3;
  const pitch = inner / (2 * count); // vertical units per row (bar to bar)
  const font = Math.floor(Math.min(pitch * 0.78, inner / totalEm));
  const rows = [];
  const bars = [];
  const ones = [];
  let barStart = geometry.pad;
  shown.forEach((a, k) => {
    const barY = Math.round(geometry.pad + pitch * (2 * k + 1));
    barStart += (widthEm(a) + geometry.gapEm) * font;
    rows.push([Math.round(barStart - geometry.gapEm * font), barY, a]);
    if (k < count - 1) {
      const x1 = Math.round(barStart);
      const x2 = geometry.box - geometry.pad;
      bars.push([x1, x2, barY]);
      ones.push([Math.round((x1 + x2) / 2), Math.round(barY - pitch * 0.45)]);
    }
  });
  const last = rows[rows.length - 1];
  const convergents = convergentsOf(terms).slice(0, geometry.maxConvergents);
  return {
    type: 'continued_fraction',
    terms: shown,
    font,
    rows,
    bars,
    ones,
    dots: [Math.round(last[0] + geometry.gapEm * font), last[1]],
    convergents,
    caption: 'Best approximations: ' + convergents.join(', '),
  };
}

/**
 * Convergents p_k / q_k of a continued fraction, as text ("3", "22/7", ...; an integer when q_k = 1), while q_k <= maxDenominator.
 * @param {number[]} terms - [a0, a1, ...] (validated).
 * @returns {string[]} convergents in order.
 */
function convergentsOf(terms) {
  const out = [];
  let pPrev = 1;
  let qPrev = 0;
  let p = terms[0];
  let q = 1;
  out.push(String(p));
  for (let k = 1; k < terms.length; k += 1) {
    const pNext = terms[k] * p + pPrev;
    const qNext = terms[k] * q + qPrev;
    if (qNext > CONFIG.cf.maxDenominator || !Number.isSafeInteger(pNext)) {
      break;
    }
    pPrev = p;
    qPrev = q;
    p = pNext;
    q = qNext;
    out.push(q === 1 ? String(p) : p + '/' + q);
  }
  return out;
}

/**
 * Factor tree plot (1000 x 800 box): leaves evenly spaced in tree order, inner nodes centred over their
 * children, one level per depth; edges shortened so they do not touch the labels.
 * @param {number|null} n - the integer.
 * @returns {object|null} { type: "factor_tree", font, nodes: [[x, y, base, exp, r]] (exp "" for 1; r = circle
 *   radius of a leaf, 0 for an inner node), edges: [[x1, y1, x2, y2]], tex ("n = p^{k} \\times ...", KaTeX), caption
 *   (the same in plain text) } (box units, integers; y = text centre) or null.
 */
function treePlot(n) {
  const root = factorTree(n);
  if (root === null) {
    return null;
  }
  const geometry = CONFIG.tree;
  const [width, height] = geometry.box;
  const leaves = [];
  let depth = 0;
  const walk = (node, level) => {
    node.level = level;
    depth = Math.max(depth, level);
    if (node.children.length === 0) {
      leaves.push(node);
    }
    node.children.forEach((child) => walk(child, level + 1));
  };
  walk(root, 0);
  const slot = (width - 2 * geometry.pad) / leaves.length;
  // Font: the widest label must fit its slot (leaves) or the box (root); rows must not touch.
  const labelEm = (node) => String(node.base).length * geometry.digitEm + (node.exp > 1 ? 0.5 * String(node.exp).length : 0);
  const leafEm = Math.max(...leaves.map(labelEm));
  const rowPitch = depth > 0 ? (height - 2 * geometry.pad) / depth : 0;
  let font = Math.min(geometry.maxFont, (slot * 0.9) / Math.max(leafEm + 2 * geometry.leafPadEm, 2 * geometry.leafMinEm),
    (width - 2 * geometry.pad) / labelEm(root));
  if (depth > 0) {
    font = Math.min(font, rowPitch / 1.9);
  }
  font = Math.floor(font);
  const top = depth > 0 ? geometry.pad + font * 0.6 : height / 2;
  const pitch = depth > 0 ? (height - 2 * geometry.pad - font * 0.6 - font * geometry.leafMinEm * 1.2) / depth : 0;
  leaves.forEach((leaf, i) => {
    leaf.x = geometry.pad + slot * (i + 0.5);
  });
  const place = (node) => {
    node.children.forEach(place);
    if (node.children.length > 0) {
      node.x = (node.children[0].x + node.children[node.children.length - 1].x) / 2;
    }
    node.y = top + node.level * pitch;
  };
  place(root);
  const nodes = [];
  const edges = [];
  const gap = font * geometry.edgeGapEm; // box units kept free above and below an inner node's label
  // Leaves (prime powers) are circled: radius from the label width, at least leafMinEm.
  const radius = (node) => (node.children.length > 0 ? 0
    : Math.max(geometry.leafMinEm * font, (labelEm(node) / 2 + geometry.leafPadEm) * font));
  const emit = (node) => {
    nodes.push([Math.round(node.x), Math.round(node.y), node.base, node.exp > 1 ? node.exp : '', Math.round(radius(node))]);
    node.children.forEach((child) => {
      const dx = child.x - node.x;
      const dy = child.y - node.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      const cutTop = Math.min(gap / Math.max(dy / length, 0.3), length / 3);
      const cutBottom = Math.min(radius(child) > 0 ? radius(child) + 0.15 * font : cutTop, length / 3);
      edges.push([
        Math.round(node.x + (dx / length) * cutTop), Math.round(node.y + (dy / length) * cutTop),
        Math.round(child.x - (dx / length) * cutBottom), Math.round(child.y - (dy / length) * cutBottom),
      ]);
      emit(child);
    });
  };
  emit(root);
  const factors = primeFactors(n);
  const isPrime = factors.length === 1 && factors[0][1] === 1;
  const tex = isPrime ? n + '\\ \\text{is prime}' : n + ' = ' + factors.map((f) => (f[1] > 1 ? f[0] + '^{' + f[1] + '}' : String(f[0]))).join(' \\times ');
  const plain = factors.map((f) => (f[1] > 1 ? f[0] + '^' + f[1] : String(f[0]))).join(' ' + CONFIG.times + ' ');
  return {
    type: 'factor_tree',
    font,
    nodes,
    edges,
    tex,
    caption: isPrime ? groupDigits(n) + ' is prime' : groupDigits(n) + ' = ' + plain,
  };
}

/**
 * One node of the factor tree (see factorTree).
 * @param {number} value - the node's integer.
 * @param {Array<number[]>} factors - its factorisation [[prime, power], ...], primes ascending.
 * @param {boolean} isRoot - whether this is the root.
 * @returns {object} node { value, base, exp, children }.
 */
function treeNode(value, factors, isRoot) {
  if (factors.length === 1 && (!isRoot || factors[0][1] === 1)) {
    return { value, base: factors[0][0], exp: factors[0][1], children: [] };
  }
  let small;
  if (factors.length === 1) {
    small = factors[0][0]; // root prime power p^k: p and p^(k-1)
  } else {
    small = balancedDivisor(value, factors);
  }
  const large = value / small;
  return {
    value,
    base: value,
    exp: 1,
    children: [treeNode(small, primeFactors(small), false), treeNode(large, primeFactors(large), false)],
  };
}

/**
 * The divisor d of value with d <= sqrt(value) closest to sqrt(value), d > 1, whose cofactor is not 1.
 * @param {number} value - integer with at least two distinct prime factors.
 * @param {Array<number[]>} factors - [[prime, power], ...].
 * @returns {number} divisor.
 */
function balancedDivisor(value, factors) {
  let divisors = [1];
  factors.forEach(([prime, power]) => {
    const next = [];
    divisors.forEach((d) => {
      let multiple = d;
      for (let k = 0; k <= power; k += 1) {
        next.push(multiple);
        multiple *= prime;
      }
    });
    divisors = next;
  });
  const root = Math.sqrt(value);
  let best = factors[0][0];
  divisors.forEach((d) => {
    if (d > 1 && d <= root && d > best) {
      best = d;
    }
  });
  return best;
}

/**
 * Prime factorisation by trial division (fine up to 10^12: divisors up to 10^6).
 * @param {number} n - integer >= 2.
 * @returns {Array<number[]>} [[prime, power], ...], primes ascending.
 */
function primeFactors(n) {
  const out = [];
  let rest = n;
  for (let p = 2; p * p <= rest; p += p === 2 ? 1 : 2) {
    if (rest % p === 0) {
      let power = 0;
      while (rest % p === 0) {
        rest /= p;
        power += 1;
      }
      out.push([p, power]);
    }
  }
  if (rest > 1) {
    out.push([rest, 1]);
  }
  return out;
}

/**
 * Sieve of Eratosthenes.
 * @param {number} limit - largest integer to classify.
 * @returns {Uint8Array} composite[k] = 1 if k is composite (0 and 1 are marked 1 too).
 */
function sieve(limit) {
  const composite = new Uint8Array(limit + 1);
  composite[0] = 1;
  if (limit >= 1) {
    composite[1] = 1;
  }
  for (let p = 2; p * p <= limit; p += 1) {
    if (!composite[p]) {
      for (let multiple = p * p; multiple <= limit; multiple += p) {
        composite[multiple] = 1;
      }
    }
  }
  return composite;
}

// ---------------------------------------------------------------------------------------------
// Dates, credit and text
// ---------------------------------------------------------------------------------------------

/**
 * Local date as "MM-DD" in an IANA zone (CONFIG.defaultZone when missing or invalid).
 * @param {Date} now - the instant.
 * @param {*} zone - IANA zone name.
 * @returns {string} "MM-DD".
 */
function localMonthDay(now, zone) {
  let timeZone = CONFIG.defaultZone;
  try {
    if (typeof zone === 'string' && zone !== '') {
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
      timeZone = zone;
    }
  } catch (error) {
    timeZone = CONFIG.defaultZone;
  }
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, month: '2-digit', day: '2-digit' }).formatToParts(now);
  const month = parts.find((p) => p.type === 'month').value;
  const day = parts.find((p) => p.type === 'day').value;
  return month + '-' + day;
}

/**
 * Index of a "MM-DD" date in a leap year (01-01 = 0, 12-31 = 365).
 * @param {*} date - "MM-DD".
 * @returns {number} 0..365, or -1 for an invalid date.
 */
function dayIndex(date) {
  const match = /^(\d\d)-(\d\d)$/.exec(textOf(date));
  if (!match) {
    return -1;
  }
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > MONTH_DAYS[month - 1]) {
    return -1;
  }
  let index = day - 1;
  for (let m = 0; m < month - 1; m += 1) {
    index += MONTH_DAYS[m];
  }
  return index;
}

/**
 * "MM-DD" as "14 March".
 * @param {*} date - "MM-DD".
 * @returns {string} label, or "" for an invalid date.
 */
function dateLabel(date) {
  if (dayIndex(date) < 0) {
    return '';
  }
  const [month, day] = date.split('-').map(Number);
  return day + ' ' + CONFIG.months[month - 1];
}

/**
 * Credit line from the source URLs: known names in first-seen order, joined by a middle dot, plus "(CC BY-SA)"
 * when a CC BY-SA source is among them.
 * @param {*} sources - array of URLs.
 * @returns {string} credit, or "" without sources.
 */
function creditOf(sources) {
  const names = [];
  let shareAlike = false;
  (Array.isArray(sources) ? sources : []).forEach((url) => {
    const match = /^https?:\/\/([^/?#]+)/i.exec(textOf(url));
    if (!match) {
      return;
    }
    const host = match[1].toLowerCase().replace(/^www\./, '');
    const known = CONFIG.sourceNames.find(([suffix]) => host === suffix || host.endsWith('.' + suffix));
    const name = known ? known[1] : host;
    if (known && known[2]) {
      shareAlike = true;
    }
    if (!names.includes(name)) {
      names.push(name);
    }
  });
  if (names.length === 0) {
    return '';
  }
  return names.join(' ' + CONFIG.middot + ' ') + (shareAlike ? ' (CC BY-SA)' : '');
}

/**
 * The integer in a plain value such as "1729", "6 174" or "8,128".
 * @param {*} text - value_plain.
 * @returns {number|null} the integer, or null if the text is not a plain integer.
 */
function integerOf(text) {
  const compact = textOf(text).replace(/[\s,]/g, '');
  if (!/^\d{1,15}$/.test(compact)) {
    return null;
  }
  return Number(compact);
}

/**
 * Integer with comma-separated groups of three ("10,201"); up to 4 digits no grouping.
 * @param {number} n - non-negative integer.
 * @returns {string} grouped digits.
 */
function groupDigits(n) {
  const text = String(n);
  if (text.length <= 4) {
    return text;
  }
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Collapse all whitespace runs to single spaces.
 * @param {string} text - raw text.
 * @returns {string} collapsed, trimmed text.
 */
function collapse(text) {
  return textOf(text).replace(/\s+/g, ' ').trim();
}

/**
 * Cut text to at most `limit` characters at a word boundary, with an ellipsis.
 * @param {string} text - collapsed text.
 * @param {number} limit - maximum characters (the ellipsis counts).
 * @returns {string} text of at most `limit` characters.
 */
function shorten(text, limit) {
  if (text.length <= limit) {
    return text;
  }
  let head = text.slice(0, limit - CONFIG.ellipsis.length);
  if (text[head.length] !== ' ' && head.includes(' ')) {
    head = head.slice(0, head.lastIndexOf(' '));
  }
  return head.replace(/[\s.,;:!?-]+$/, '') + CONFIG.ellipsis;
}

/**
 * @param {*} value - anything.
 * @returns {string} the value if it is a string, else an empty string.
 */
function textOf(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Length of a string in UTF-8 bytes (portable, no TextEncoder needed).
 * @param {string} text - any string.
 * @returns {number} bytes.
 */
function utf8Bytes(text) {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * @param {*} value - anything.
 * @returns {boolean} true for non-null, non-array objects.
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// CommonJS export (L-05): TRMNL's serverless Node runtime prepends `require('fs')` to this file and calls
// run(input), so the file must not be an ES module. Node's ESM import still sees these names (tests, build).
if (typeof module !== 'undefined') {
  module.exports = { run, transform, pickDay, ulamCells, digitCounts, factorTree, computePlot, localMonthDay, creditOf };
}
