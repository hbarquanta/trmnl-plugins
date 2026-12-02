// Transform for the TRMNL plugin "Molecule of the Day".
// Input: IDX_0 = the day file of today's UTC date, IDX_1 = the day file of tomorrow's UTC date
// (data/days/MM-DD.json; each a parsed object, { data: "<json text>" } or missing), plus trmnl.user.time_zone_iana.
// The older single-file input (the day file itself, or { data }) is still accepted.
// Output: the molecule of the day file whose date is the local date, rotated by the local hour and projected into a 1000 x 1000 box, plus text,
// at most 4500 bytes as JSON.
// Spec: docs/specs/molecule-of-the-day.md

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
const CONFIG = {
  defaultZone: 'Europe/Vienna',
  failureMessage: 'No molecule today',
  credit: 'PubChem ' + String.fromCharCode(183) + ' Wikipedia (CC BY-SA)',
  maxOutputBytes: 4500, // bytes of JSON.stringify(output) in UTF-8
  boxSize: 1000, // projected coordinates are integers 0..boxSize
  degreesPerHour: 15, // degrees of rotation about the vertical axis per local hour
  tiltDegrees: 20, // degrees of tilt about the horizontal axis
  maxHydrogenAtoms: 40, // above this many atoms in total, hydrogens are dropped
  roundStep: 2, // box units; coordinates rounded to multiples of this if the output is too large
  maxUnitsPerAngstrom: 200, // box units per Angstrom; keeps tiny molecules from filling the box
  atomRadiusFactor: 0.3, // display radius = this x van der Waals radius (ball-and-stick)
  // Van der Waals radii in Angstrom (CPK-like ratios): H small, C medium, heavier larger.
  vdwRadius: { H: 1.1, C: 1.7, N: 1.55, O: 1.52, F: 1.47, P: 1.8, S: 1.8, Cl: 1.75, Br: 1.85, I: 1.98 },
  defaultVdwRadius: 1.9, // Angstrom, elements not in the table (metals etc.)
  bondWidthPerOrder: 8, // box units per bond order (order capped at maxBondOrder)
  maxBondOrder: 3,
  shadeHeavyMax: 9, // heavy atoms use shade 0..9 (front 0)
  shadeHydrogenMin: 10, // hydrogens use shade 10..15 (always the lightest group)
  shadeMax: 15,
  noLabelElements: ['C', 'H'],
  storyMaxSentences: 2,
  storyMaxChars: 260, // characters; the ellipsis counts
  storyShrinkStepChars: 20, // characters; story limit reduction if the output is too large
  storyMinChars: 60,
  // Words whose final "." does not end a sentence (compared lower case, without the final dot).
  abbreviations: ['e.g', 'i.e', 'etc', 'approx', 'ca', 'c', 'vs', 'cf', 'al', 'st', 'dr', 'mr', 'mrs', 'ms', 'no', 'nos',
    'fig', 'inc', 'ltd', 'co', 'corp', 'prof', 'sr', 'jr', 'u.s', 'u.k', 'vol', 'ed', 'mt', 'ft'],
  ellipsis: String.fromCharCode(8230), // horizontal ellipsis
  undatedDistance: 367, // days; a file without a valid date loses to any dated one (but is shown when alone)
};

// Days in each month of a leap year (02-29 is a valid date of the day files).
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ---------------------------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------------------------

/**
 * Entry point called by TRMNL.
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } } (or the single day file, or
 *   { data: "<json text>" }); any part may be missing.
 * @returns {object} merge variables for the Liquid markup.
 */
function run(input) {
  return transform(input, new Date());
}

/**
 * Pick the day file for the local date, rotate and project its molecule. Never throws.
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }; IDX_k is a day file object,
 *   { data: "<json text>" | object } or missing. Without IDX_0 and IDX_1 the input itself is the only candidate
 *   (the day file, or { data }), as before 2026-12-02.
 * @param {Date} [now] - the current instant (injectable for tests).
 * @returns {object} { ok: true, name, category, hook, formula_tex, weight (g/mol), story, n_atoms, heavy_atoms,
 *   atoms: [[cx, cy, r, shade, label]], bonds: [[x1, y1, x2, y2, w]], credit } (coordinates in box units 0..1000),
 *   or { ok: false, message }.
 */
function transform(input, now = new Date()) {
  try {
    return buildOutput(input, now);
  } catch (error) {
    return failureOutput();
  }
}

// ---------------------------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------------------------

/**
 * Assemble the output object (may throw; transform() catches).
 * @param {object} input - raw plugin input.
 * @param {Date} now - current instant.
 * @returns {object} output object.
 */
function buildOutput(input, now) {
  const safeInput = isObject(input) ? input : {};
  const zone = resolveZone(readPath(safeInput, ['trmnl', 'user', 'time_zone_iana']));
  const hour = localHour(now, zone);
  const polled = 'IDX_0' in safeInput || 'IDX_1' in safeInput;
  const candidates = polled ? [safeInput.IDX_0, safeInput.IDX_1] : [safeInput];
  const day = pickDay(candidates.map(unwrap), localMonthDay(now, zone));
  if (day === null) {
    return failureOutput();
  }
  const molecule = parseMolecule(day);

  const nAtoms = molecule.atoms.length;
  const heavyAtoms = molecule.atoms.filter((atom) => atom.symbol !== 'H').length;
  const dropHydrogenFirst = nAtoms > CONFIG.maxHydrogenAtoms;

  const base = {
    ok: true,
    name: textOf(molecule.name),
    category: textOf(molecule.category),
    hook: textOf(molecule.hook),
    formula_tex: formulaToTex(textOf(molecule.formula)),
    weight: roundTo(Number(molecule.weight), 2),
    n_atoms: nAtoms,
    heavy_atoms: heavyAtoms,
  };
  if (!Number.isFinite(base.weight)) {
    base.weight = 0;
  }
  const story = collapse(textOf(molecule.story));

  // Stages: as given (hydrogens dropped above the atom limit), without hydrogens, rounded coordinates, shorter story.
  const stages = [
    { dropHydrogen: dropHydrogenFirst, step: 1 },
    { dropHydrogen: true, step: 1 },
    { dropHydrogen: true, step: CONFIG.roundStep },
  ];
  let output = null;
  for (const stage of stages) {
    output = assemble(base, story, CONFIG.storyMaxChars, molecule, hour, stage);
    if (utf8Bytes(JSON.stringify(output)) <= CONFIG.maxOutputBytes) {
      return output;
    }
  }
  const lastStage = stages[stages.length - 1];
  let limit = CONFIG.storyMaxChars;
  while (utf8Bytes(JSON.stringify(output)) > CONFIG.maxOutputBytes && limit > CONFIG.storyMinChars) {
    limit -= CONFIG.storyShrinkStepChars;
    output = assemble(base, story, limit, molecule, hour, lastStage);
  }
  return utf8Bytes(JSON.stringify(output)) > CONFIG.maxOutputBytes ? failureOutput() : output;
}

/**
 * Combine text fields and projected geometry into the output object.
 * @param {object} base - text and count fields.
 * @param {string} story - collapsed Wikipedia extract.
 * @param {number} storyLimit - maximum story characters.
 * @param {object} molecule - parsed molecule.
 * @param {number} hour - local hour 0-23.
 * @param {{dropHydrogen: boolean, step: number}} stage - size-budget stage.
 * @returns {object} output object.
 */
function assemble(base, story, storyLimit, molecule, hour, stage) {
  const view = project(molecule, hour, stage.dropHydrogen, stage.step);
  return {
    ok: true,
    name: base.name,
    category: base.category,
    hook: base.hook,
    formula_tex: base.formula_tex,
    weight: base.weight,
    story: shortenStory(story, storyLimit),
    n_atoms: base.n_atoms,
    heavy_atoms: base.heavy_atoms,
    atoms: view.atoms,
    bonds: view.bonds,
    credit: CONFIG.credit,
  };
}

/**
 * Output when no molecule can be shown.
 * @returns {{ok: boolean, message: string}} failure object.
 */
function failureOutput() {
  return { ok: false, message: CONFIG.failureMessage };
}

/**
 * Choose the day file whose date equals the local date; if none does, the one closest to it (days on a
 * leap-year circle, a tie goes to the first); a file without a valid date counts as farther than any dated one;
 * a missing file or one without a drawable molecule is skipped. Never throws.
 * @param {Array<object|null>} days - candidate day files in input order (IDX_0, IDX_1).
 * @param {string} localDate - local date "MM-DD".
 * @returns {object|null} the chosen day file, or null if no candidate has a molecule.
 */
function pickDay(days, localDate) {
  try {
    const target = dayIndex(localDate);
    let best = null;
    let bestDistance = Infinity;
    (Array.isArray(days) ? days : []).forEach((day) => {
      if (!isObject(day) || !hasMolecule(day)) {
        return;
      }
      const index = dayIndex(day.date);
      let distance = CONFIG.undatedDistance;
      if (index >= 0 && target >= 0) {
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
 * Whether a day file parses into a molecule.
 * @param {object} day - day file object.
 * @returns {boolean} true if parseMolecule accepts it.
 */
function hasMolecule(day) {
  try {
    parseMolecule(day);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Read one polled file: the object itself, or its `data` member (JSON text or object).
 * @param {*} value - IDX_k of the input (or the whole single-file input).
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

/**
 * Read the day file from the input (object itself or { data: text | object }) and validate it.
 * @param {object} input - raw plugin input.
 * @returns {{name, category, hook, formula, weight, story, dims: number, atoms: object[], bonds: number[][]}} molecule;
 *   atoms are { symbol, x, y, z } in Angstrom.
 */
function parseMolecule(input) {
  let source = input;
  if (typeof input.data === 'string') {
    source = JSON.parse(input.data);
  } else if (isObject(input.data)) {
    source = input.data;
  }
  if (!isObject(source) || !Array.isArray(source.atoms) || source.atoms.length === 0) {
    throw new Error('no atoms');
  }
  const atoms = source.atoms.map((raw) => {
    const valid = Array.isArray(raw) && typeof raw[0] === 'string' && [1, 2, 3].every((k) => Number.isFinite(raw[k]));
    if (!valid) {
      throw new Error('bad atom');
    }
    return { symbol: raw[0], x: raw[1], y: raw[2], z: raw[3] };
  });
  const rawBonds = Array.isArray(source.bonds) ? source.bonds : [];
  const bonds = rawBonds.filter((bond) => Array.isArray(bond)
    && Number.isInteger(bond[0]) && Number.isInteger(bond[1])
    && bond[0] >= 0 && bond[1] >= 0 && bond[0] < atoms.length && bond[1] < atoms.length && bond[0] !== bond[1]);
  return {
    name: source.name,
    category: source.category,
    hook: source.hook,
    formula: source.formula,
    weight: source.weight,
    story: source.story,
    dims: source.dims === 2 ? 2 : 3,
    atoms,
    bonds: bonds.map((bond) => [bond[0], bond[1], Number.isFinite(bond[2]) ? bond[2] : 1]),
  };
}

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

/**
 * Rotate, project (orthographic) and scale the molecule into the box.
 * Rotation: 15 deg x hour about the vertical axis, then a fixed tilt about the horizontal axis (3D only).
 * @param {object} molecule - parsed molecule (Angstrom).
 * @param {number} hour - local hour 0-23.
 * @param {boolean} dropHydrogen - leave out H atoms and their bonds.
 * @param {number} step - coordinates are rounded to multiples of this (box units).
 * @returns {{atoms: Array, bonds: Array}} atoms [cx, cy, r, shade, label] back to front,
 *   bonds [x1, y1, x2, y2, w] (box units, integers).
 */
function project(molecule, hour, dropHydrogen, step) {
  // Indices of kept atoms, and the old-to-new index map.
  const kept = [];
  const newIndex = new Map();
  molecule.atoms.forEach((atom, index) => {
    if (!(dropHydrogen && atom.symbol === 'H')) {
      newIndex.set(index, kept.length);
      kept.push(index);
    }
  });
  if (kept.length === 0) {
    throw new Error('no atoms left');
  }

  // Centre on the centroid (Angstrom).
  const count = kept.length;
  const centroid = { x: 0, y: 0, z: 0 };
  kept.forEach((index) => {
    centroid.x += molecule.atoms[index].x / count;
    centroid.y += molecule.atoms[index].y / count;
    centroid.z += molecule.atoms[index].z / count;
  });

  const is3d = molecule.dims !== 2;
  const yaw = is3d ? radians(CONFIG.degreesPerHour * hour) : 0;
  const tilt = is3d ? radians(CONFIG.tiltDegrees) : 0;
  const points = kept.map((index) => {
    const atom = molecule.atoms[index];
    const x = atom.x - centroid.x;
    const y = atom.y - centroid.y;
    const z = atom.z - centroid.z;
    // About the vertical (y) axis.
    const xTurned = x * Math.cos(yaw) + z * Math.sin(yaw);
    const zTurned = -x * Math.sin(yaw) + z * Math.cos(yaw);
    // About the horizontal (x) axis; z points toward the viewer.
    const yTilted = y * Math.cos(tilt) - zTurned * Math.sin(tilt);
    const zTilted = y * Math.sin(tilt) + zTurned * Math.cos(tilt);
    return {
      symbol: atom.symbol,
      sx: xTurned, // Angstrom, right
      sy: -yTilted, // Angstrom, down (screen)
      depth: zTilted, // Angstrom, larger = nearer the viewer
      radius: atomRadiusAngstrom(atom.symbol),
    };
  });

  // Scale: 3D uses the bounding sphere (the scale does not change with the hour); 2D fits the extent.
  let scale;
  let centreX = 0;
  let centreY = 0;
  if (is3d) {
    const reach = Math.max(...points.map((p) => Math.hypot(p.sx, p.sy, p.depth) + p.radius));
    scale = CONFIG.boxSize / (2 * reach);
  } else {
    const minX = Math.min(...points.map((p) => p.sx - p.radius));
    const maxX = Math.max(...points.map((p) => p.sx + p.radius));
    const minY = Math.min(...points.map((p) => p.sy - p.radius));
    const maxY = Math.max(...points.map((p) => p.sy + p.radius));
    scale = CONFIG.boxSize / Math.max(maxX - minX, maxY - minY);
    centreX = (minX + maxX) / 2;
    centreY = (minY + maxY) / 2;
  }
  scale = Math.min(scale, CONFIG.maxUnitsPerAngstrom);
  const half = CONFIG.boxSize / 2;

  const depths = points.map((p) => p.depth);
  const nearest = Math.max(...depths);
  const farthest = Math.min(...depths);
  const depthRange = nearest - farthest;

  const placed = points.map((p) => {
    const radius = Math.max(1, Math.round(p.radius * scale));
    const cx = clamp(snap(half + (p.sx - centreX) * scale, step), 0, CONFIG.boxSize);
    const cy = clamp(snap(half + (p.sy - centreY) * scale, step), 0, CONFIG.boxSize);
    const depthFraction = depthRange > 0 ? (nearest - p.depth) / depthRange : 0; // 0 front .. 1 back
    return { cx, cy, r: radius, shade: shadeOf(p.symbol, depthFraction), label: labelOf(p.symbol), depth: p.depth };
  });

  // Bonds, endpoints shortened to the atom radii; skipped if the atoms overlap.
  const bonds = [];
  molecule.bonds.forEach((bond) => {
    const a = newIndex.get(bond[0]);
    const b = newIndex.get(bond[1]);
    if (a === undefined || b === undefined) {
      return;
    }
    const from = placed[a];
    const to = placed[b];
    const dx = to.cx - from.cx;
    const dy = to.cy - from.cy;
    const length = Math.hypot(dx, dy);
    if (length <= from.r + to.r) {
      return;
    }
    const ux = dx / length;
    const uy = dy / length;
    const width = CONFIG.bondWidthPerOrder * Math.max(1, Math.min(bond[2], CONFIG.maxBondOrder));
    bonds.push({
      depth: (from.depth + to.depth) / 2,
      row: [
        snap(from.cx + ux * from.r, step), snap(from.cy + uy * from.r, step),
        snap(to.cx - ux * to.r, step), snap(to.cy - uy * to.r, step),
        width,
      ],
    });
  });
  bonds.sort((p, q) => p.depth - q.depth);

  const atoms = placed.slice().sort((p, q) => p.depth - q.depth);
  return {
    atoms: atoms.map((p) => [p.cx, p.cy, p.r, p.shade, p.label]),
    bonds: bonds.map((bond) => bond.row),
  };
}

/**
 * Display radius of an atom.
 * @param {string} symbol - element symbol.
 * @returns {number} radius in Angstrom.
 */
function atomRadiusAngstrom(symbol) {
  const vdw = Object.prototype.hasOwnProperty.call(CONFIG.vdwRadius, symbol) ? CONFIG.vdwRadius[symbol] : CONFIG.defaultVdwRadius;
  return vdw * CONFIG.atomRadiusFactor;
}

/**
 * Grey level 0..15 from depth and element: heavy atoms 0..9, hydrogens 10..15 (front 0, back 15 within range).
 * @param {string} symbol - element symbol.
 * @param {number} depthFraction - 0 (front) to 1 (back).
 * @returns {number} integer shade.
 */
function shadeOf(symbol, depthFraction) {
  if (symbol === 'H') {
    const span = CONFIG.shadeMax - CONFIG.shadeHydrogenMin;
    return CONFIG.shadeHydrogenMin + Math.round(depthFraction * span);
  }
  return Math.round(depthFraction * CONFIG.shadeHeavyMax);
}

/**
 * Label of an atom: the symbol for heteroatoms, empty for C and H.
 * @param {string} symbol - element symbol.
 * @returns {string} label.
 */
function labelOf(symbol) {
  return CONFIG.noLabelElements.includes(symbol) ? '' : symbol;
}

/**
 * Round to a multiple of `step`.
 * @param {number} value - number.
 * @param {number} step - positive step.
 * @returns {number} integer multiple of step.
 */
function snap(value, step) {
  return Math.round(value / step) * step;
}

/**
 * @param {number} value - number.
 * @param {number} low - lower bound.
 * @param {number} high - upper bound.
 * @returns {number} value limited to [low, high].
 */
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

/**
 * @param {number} degrees - angle in degrees.
 * @returns {number} angle in radians.
 */
function radians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * @param {number} value - number.
 * @param {number} decimals - decimals.
 * @returns {number} rounded number.
 */
function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------------------------
// Formula
// ---------------------------------------------------------------------------------------------

/**
 * Hill formula to TeX: "C9H8O4" -> "C_{9}H_{8}O_{4}" (subscripts only for counts above 1; a trailing charge becomes a superscript).
 * @param {string} formula - molecular formula.
 * @returns {string} TeX text (empty if the formula is empty).
 */
function formulaToTex(formula) {
  const match = /^((?:[A-Z][a-z]?\d*)*)([+-]\d*)?$/.exec(formula.trim());
  if (match === null) {
    return formula.trim();
  }
  const body = match[1].replace(/([A-Z][a-z]?)(\d*)/g, (whole, symbol, digits) => {
    return digits !== '' && Number(digits) > 1 ? `${symbol}_{${digits}}` : symbol;
  });
  return match[2] ? `${body}^{${match[2]}}` : body;
}

// ---------------------------------------------------------------------------------------------
// Zone and hour
// ---------------------------------------------------------------------------------------------

/**
 * Return the zone if Intl accepts it, else the default zone.
 * @param {*} zone - candidate IANA zone name.
 * @returns {string} a valid IANA zone name.
 */
function resolveZone(zone) {
  if (typeof zone !== 'string' || zone.trim() === '') {
    return CONFIG.defaultZone;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch (error) {
    return CONFIG.defaultZone;
  }
}

/**
 * Local date of an instant as "MM-DD".
 * @param {Date} now - the instant.
 * @param {string} zone - valid IANA zone name.
 * @returns {string} "MM-DD".
 */
function localMonthDay(now, zone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: '2-digit', day: '2-digit' }).formatToParts(now);
  const month = parts.find((part) => part.type === 'month').value;
  const day = parts.find((part) => part.type === 'day').value;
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
 * Local hour of an instant.
 * @param {Date} now - the instant.
 * @param {string} zone - valid IANA zone name.
 * @returns {number} hour 0-23.
 */
function localHour(now, zone) {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' });
  const hourPart = formatter.formatToParts(now).find((part) => part.type === 'hour');
  return Number(hourPart.value) % 24;
}

// ---------------------------------------------------------------------------------------------
// Story
// ---------------------------------------------------------------------------------------------

/**
 * Collapse all whitespace runs to single spaces.
 * @param {string} text - raw text.
 * @returns {string} collapsed, trimmed text.
 */
function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Split text into sentences: ".", "!" or "?" followed by a space and a capital letter or digit,
 * unless the word before the dot is an abbreviation or a single-letter initial (a digit such as "0." ends a sentence).
 * @param {string} text - collapsed text.
 * @returns {string[]} sentences, punctuation kept.
 */
function splitSentences(text) {
  const sentences = [];
  const boundary = /([.!?])\s+(?=[A-Z0-9])/g;
  let start = 0;
  let match = boundary.exec(text);
  while (match !== null) {
    const end = match.index + 1;
    const candidate = text.slice(start, end);
    if (!endsWithAbbreviation(candidate)) {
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
 * Whether a sentence candidate ends in an abbreviation such as "approx." or "e.g." rather than a real end.
 * @param {string} candidate - text ending in ".", "!" or "?".
 * @returns {boolean} true if the final dot belongs to an abbreviation.
 */
function endsWithAbbreviation(candidate) {
  if (!candidate.endsWith('.')) {
    return false;
  }
  const lastWord = candidate.split(' ').pop().replace(/\.$/, '').toLowerCase();
  return /^[a-z]$/.test(lastWord) || CONFIG.abbreviations.includes(lastWord);
}

/**
 * First sentences of the story, at most `limit` characters: whole sentences if they fit, else a cut at a space plus ellipsis.
 * @param {string} text - collapsed story.
 * @param {number} limit - maximum length in characters (the ellipsis counts).
 * @returns {string} text of at most `limit` characters.
 */
function shortenStory(text, limit) {
  const sentences = splitSentences(text).slice(0, CONFIG.storyMaxSentences);
  let kept = '';
  for (const sentence of sentences) {
    const joined = kept === '' ? sentence : `${kept} ${sentence}`;
    if (joined.length > limit) {
      break;
    }
    kept = joined;
  }
  if (kept !== '') {
    return kept;
  }
  if (text.length <= limit) {
    return text;
  }
  let head = text.slice(0, limit - CONFIG.ellipsis.length);
  const cutsMidWord = text[head.length] !== ' ';
  if (cutsMidWord && head.includes(' ')) {
    head = head.slice(0, head.lastIndexOf(' '));
  }
  head = head.replace(new RegExp('[\\s.,;:!?\\-' + String.fromCharCode(8211, 8212) + ']+$'), ''); // also en and em dash
  return head + CONFIG.ellipsis;
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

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
    if (codePoint < 0x80) {
      bytes += 1;
    } else if (codePoint < 0x800) {
      bytes += 2;
    } else if (codePoint < 0x10000) {
      bytes += 3;
    } else {
      bytes += 4;
    }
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

/**
 * Safely read a nested property.
 * @param {*} root - start object.
 * @param {string[]} keys - property path.
 * @returns {*} the value or undefined.
 */
function readPath(root, keys) {
  let current = root;
  for (const key of keys) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}

// CommonJS export: TRMNL's serverless Node runtime prepends `require('fs')` to this file and calls
// run(input), so the file must not be an ES module. Node's ESM import still sees these names (tests).
if (typeof module !== 'undefined') {
  module.exports = { run, transform, pickDay, localMonthDay };
}
