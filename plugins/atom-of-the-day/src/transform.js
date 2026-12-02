// Transform for the TRMNL plugin "Atom of the Day".
// Input: IDX_0 = the day file of today's UTC date, IDX_1 = the day file of tomorrow's UTC date
// (data/days/MM-DD.json; each a parsed object, { data: "<json text>" } or missing), plus trmnl.user.time_zone_iana.
// Output: the day whose mmdd is the local date (closest otherwise), with the Bohr-style plate geometry, the valence
// strip, 2-3 facts, the anniversary line (only when the file's date is the local date) and one second panel that
// alternates by local hour (even: periodic trend, odd: valence orbital), at most 4500 bytes as JSON.
// Spec: docs/specs/atom-of-the-day.md (section 7 amends the draft). Pure ASCII source (L-10); CommonJS (L-05).

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
const CONFIG = {
  failureMessage: 'No atom today',
  defaultZone: 'Europe/Vienna', // IANA zone when trmnl.user.time_zone_iana is missing or invalid
  maxOutputBytes: 4500, // bytes of JSON.stringify(output) in UTF-8
  hookMaxChars: 90,
  storyMaxChars: 260, // characters; the ellipsis counts
  storyWithAnniversaryChars: 180, // story limit when the anniversary line is shown
  storyShrinkStepChars: 40, // story limit reduction while the output is too large
  storyMinChars: 100,
  factValueMaxChars: 40,
  maxFacts: 3,
  // Plate: Bohr-style shell diagram in a 1000 x 1000 box (box units, y down).
  plate: { box: 1000, nucleusRadius: 120, outerRadius: 470, ringTwist: 0.41 }, // ringTwist in radians per ring
  // Trend panel: points in a 1000 x 1000 box (x = Z, y = property value, y up), computed by the build.
  trendBox: 1000,
  credit: 'PubChem', // base credit; the rest is added below
  ellipsis: String.fromCharCode(8230),
  middot: String.fromCharCode(183),
  degree: String.fromCharCode(176),
  cubed: String.fromCharCode(179),
  minus: String.fromCharCode(8722),
};

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // leap year: 02-29 is a valid file
const L_LETTERS = 'spdf';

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
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }.
 * @param {Date} [now] - the current instant.
 * @returns {object} { ok: true, mmdd, z, symbol, name, mass, kicker, config_tex, predicted, shells, plate, valence,
 *   hook, story, facts: [{label, value}], anniversary_line, panel, credit } or { ok: false, message }.
 */
function transform(input, now) {
  try {
    const safe = isObject(input) ? input : {};
    const user = isObject(safe.trmnl) && isObject(safe.trmnl.user) ? safe.trmnl.user : {};
    const local = localParts(now instanceof Date ? now : new Date(), user.time_zone_iana);
    const day = pickDay([unwrap(safe.IDX_0), unwrap(safe.IDX_1)], local.mmdd);
    if (day === null) {
      return failureOutput();
    }
    return buildOutput(day, local);
  } catch (error) {
    return failureOutput();
  }
}

/**
 * Choose the day file whose mmdd equals the local date; if none does, the one closest to it (days on a leap-year
 * circle, a tie goes to the first); a missing or invalid file is skipped. Never throws.
 * @param {Array<object|null>} days - candidate day files in input order (IDX_0, IDX_1).
 * @param {string} localDate - local date "MM-DD".
 * @returns {object|null} the chosen day file, or null.
 */
function pickDay(days, localDate) {
  try {
    const target = dayIndex(localDate);
    let best = null;
    let bestDistance = Infinity;
    (Array.isArray(days) ? days : []).forEach((day) => {
      if (!isObject(day) || textOf(day.symbol) === '' || textOf(day.name) === '' || !Number.isInteger(day.z)) {
        return;
      }
      const index = dayIndex(day.mmdd);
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
 * Local calendar date, year and hour in a time zone (default CONFIG.defaultZone).
 * @param {Date} now - instant.
 * @param {*} zone - IANA zone name.
 * @returns {{mmdd: string, year: number, hour: number}} local "MM-DD", year and hour 0..23.
 */
function localParts(now, zone) {
  let timeZone = CONFIG.defaultZone;
  try {
    if (typeof zone === 'string' && zone !== '') {
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
      timeZone = zone;
    }
  } catch (error) {
    timeZone = CONFIG.defaultZone;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  return { mmdd: get('month') + '-' + get('day'), year: Number(get('year')), hour: Number(get('hour')) % 24 };
}

/**
 * Local "MM-DD" (same interface as Number of the Day).
 * @param {Date} now - instant.
 * @param {*} zone - IANA zone name.
 * @returns {string} "MM-DD".
 */
function localMonthDay(now, zone) {
  return localParts(now, zone).mmdd;
}

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

/**
 * Merge variables for one day file (may throw; transform catches).
 * @param {object} day - day file.
 * @param {{mmdd: string, year: number, hour: number}} local - local date parts.
 * @returns {object} output within CONFIG.maxOutputBytes, or the failure output if it cannot fit.
 */
function buildOutput(day, local) {
  const showAnniversary = isObject(day.anniversary) && day.mmdd === local.mmdd && textOf(day.anniversary.text) !== '';
  const anniversaryLine = showAnniversary ? anniversaryText(day.anniversary, local.year) : null;
  const panels = [trendPanel(day), orbitalPanel(day)];
  const preferred = local.hour % 2 === 0 ? 0 : 1;
  const panel = panels[preferred] || panels[1 - preferred] || null;
  let storyLimit = showAnniversary ? CONFIG.storyWithAnniversaryChars : CONFIG.storyMaxChars;
  const story = textOf(day.story);
  const output = {
    ok: true,
    mmdd: day.mmdd,
    z: day.z,
    symbol: day.symbol,
    name: day.name,
    mass: textOf(day.mass),
    kicker: kickerOf(day),
    config_tex: textOf(day.config_tex),
    predicted: day.predicted === true,
    shells: Array.isArray(day.shells) ? day.shells.filter((n) => Number.isInteger(n)) : [],
    plate: platePoints(day.shells),
    valence: valenceBoxes(day.config),
    hook: shorten(textOf(day.hook), CONFIG.hookMaxChars),
    story: shortenStory(story, storyLimit),
    facts: factsOf(day),
    anniversary_line: anniversaryLine,
    panel,
    credit: creditOf(panel),
  };
  while (utf8Bytes(JSON.stringify(output)) > CONFIG.maxOutputBytes) {
    if (storyLimit > CONFIG.storyMinChars) {
      storyLimit = Math.max(CONFIG.storyMinChars, storyLimit - CONFIG.storyShrinkStepChars);
      output.story = shortenStory(story, storyLimit);
    } else if (output.panel !== null) {
      output.panel = null;
      output.credit = creditOf(null);
    } else if (output.valence.length > 0) {
      output.valence = [];
    } else {
      return failureOutput();
    }
  }
  return output;
}

/**
 * "On this day in 1774 (252 years ago): <text>." or, for a culture day, "On this day: <text>.".
 * @param {object} anniversary - { year, kind, text }.
 * @param {number} localYear - the local year.
 * @returns {string} line.
 */
function anniversaryText(anniversary, localYear) {
  const text = textOf(anniversary.text).replace(/[.\s]+$/, '') + '.';
  const year = anniversary.year;
  if (anniversary.kind === 'culture' || !Number.isInteger(year)) {
    return 'On this day: ' + text;
  }
  const ago = localYear - year;
  const agoText = ago === 1 ? '1 year ago' : ago + ' years ago';
  return 'On this day in ' + year + (ago > 0 ? ' (' + agoText + ')' : '') + ': ' + text;
}

/**
 * Kicker "Noble gas . period 2 . group 18" (middle dots); f-block elements without a group: "... . f-block".
 * @param {object} day - day file.
 * @returns {string} kicker.
 */
function kickerOf(day) {
  const dot = ' ' + CONFIG.middot + ' ';
  const parts = [];
  if (textOf(day.group_block) !== '') {
    parts.push(day.group_block.charAt(0).toUpperCase() + day.group_block.slice(1));
  }
  if (Number.isInteger(day.period)) {
    parts.push('period ' + day.period);
  }
  if (Number.isInteger(day.group)) {
    parts.push('group ' + day.group);
  } else if (textOf(day.block) !== '') {
    parts.push(day.block + '-block');
  }
  return parts.join(dot);
}

/**
 * Bohr-style plate: one ring per shell, evenly spaced between the nucleus and the edge; the shell's electrons as
 * dots evenly spaced on its ring, each ring turned by CONFIG.plate.ringTwist so the dots do not form spokes.
 * @param {*} shells - electrons per shell [2, 8, ...].
 * @returns {{rings: Array<[number, number]>, dots: Array<[number, number]>, nucleus: number}} rings [radius,
 *   electrons], dot centres [x, y], nucleus radius; box units of a 1000 x 1000 box, centre (500, 500), y down.
 */
function platePoints(shells) {
  const list = Array.isArray(shells) ? shells.filter((n) => Number.isInteger(n) && n >= 0) : [];
  const p = CONFIG.plate;
  const centre = p.box / 2;
  const rings = [];
  const dots = [];
  list.forEach((count, k) => {
    const radius = Math.round(p.nucleusRadius + ((p.outerRadius - p.nucleusRadius) * (k + 1)) / list.length);
    rings.push([radius, count]);
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + k * p.ringTwist + (2 * Math.PI * i) / count;
      dots.push([Math.round(centre + radius * Math.cos(angle)), Math.round(centre + radius * Math.sin(angle))]);
    }
  });
  return { rings, dots, nucleus: p.nucleusRadius };
}

/**
 * Valence strip: the subshells after the noble-gas core, filled by Hund's rule (singly first, then paired).
 * @param {*} config - configuration "[Ar] 3d6 4s2" (n, l order).
 * @returns {Array<{label: string, boxes: string}>} one entry per subshell; boxes has one character per orbital:
 *   "2" paired, "1" one electron (spin up), "0" empty. [] when the configuration does not parse.
 */
function valenceBoxes(config) {
  const text = textOf(config).replace(/\[[A-Za-z]+\]/, '').trim();
  if (text === '') {
    return [];
  }
  const out = [];
  const tokens = text.split(/\s+/);
  for (const token of tokens) {
    const match = /^([1-7])([spdf])(\d{1,2})$/.exec(token);
    if (!match) {
      return [];
    }
    const orbitals = 2 * L_LETTERS.indexOf(match[2]) + 1;
    const count = Number(match[3]);
    let boxes = '';
    for (let i = 0; i < orbitals; i += 1) {
      boxes += count >= orbitals + i + 1 ? '2' : count >= i + 1 ? '1' : '0';
    }
    out.push({ label: match[1] + match[2], boxes });
  }
  return out;
}

/**
 * 2-3 facts in a fixed priority order; an anomalous configuration takes the third slot.
 * Regular elements: state at 25 C with melting (solid), boiling (gas) or freezing (liquid) point; density;
 * electronegativity; first ionisation energy; discovery. Predicted configurations: "Configuration: predicted" and
 * the discovery.
 * @param {object} day - day file.
 * @returns {Array<{label: string, value: string}>} facts.
 */
function factsOf(day) {
  const facts = [];
  const discovered = discoveryFact(day);
  if (day.predicted === true) {
    facts.push({ label: 'Configuration', value: 'predicted' });
    if (discovered) {
      facts.push(discovered);
    }
  } else {
    const state = stateFact(day);
    if (state) {
      facts.push(state);
    }
    if (numberText(day.density) !== '') {
      facts.push({ label: 'Density', value: numberText(day.density) + ' g/cm' + CONFIG.cubed });
    }
    if (numberText(day.en_pauling) !== '') {
      // Pauling values carry at least one decimal (PubChem stores polonium's 2.0 as "2")
      const pauling = numberText(day.en_pauling);
      facts.push({ label: 'Electronegativity', value: (pauling.indexOf('.') < 0 ? pauling + '.0' : pauling) + ' (Pauling)' });
    }
    if (numberText(day.ie_ev) !== '') {
      facts.push({ label: 'Ionisation energy', value: numberText(day.ie_ev) + ' eV' });
    }
    if (discovered) {
      facts.push(discovered);
    }
  }
  const anomaly = isObject(day.anomaly) && textOf(day.anomaly.actual) !== '' && textOf(day.anomaly.expected) !== ''
    ? { label: 'Breaks the filling rule', value: day.anomaly.actual + ', not ' + day.anomaly.expected } : null;
  const kept = facts.slice(0, anomaly ? CONFIG.maxFacts - 1 : CONFIG.maxFacts);
  if (anomaly) {
    kept.push(anomaly);
  }
  return kept.map((f) => ({ label: f.label, value: shorten(f.value, CONFIG.factValueMaxChars) }));
}

/**
 * State fact: "Solid at 25 C" melts at, "Gas at 25 C" boils at, "Liquid at 25 C" freezes at.
 * @param {object} day - day file (state, melt_c, boil_c in degrees C).
 * @returns {{label: string, value: string}|null} fact.
 */
function stateFact(day) {
  const state = textOf(day.state);
  if (!['Solid', 'Liquid', 'Gas'].includes(state)) {
    return null;
  }
  const label = state + ' at 25 ' + CONFIG.degree + 'C';
  const pick = { Solid: ['melts at', day.melt_c], Gas: ['boils at', day.boil_c], Liquid: ['freezes at', day.melt_c] }[state];
  const value = numberText(pick[1]);
  return { label, value: value === '' ? state : pick[0] + ' ' + value + ' ' + CONFIG.degree + 'C' };
}

/**
 * Discovery fact: "1774, Joseph Priestley", "Known since antiquity", or the year alone.
 * @param {object} day - day file (year_discovered, discoverers).
 * @returns {{label: string, value: string}|null} fact.
 */
function discoveryFact(day) {
  const year = textOf(String(day.year_discovered === undefined || day.year_discovered === null ? '' : day.year_discovered));
  if (/^ancient$/i.test(year)) {
    return { label: 'Discovered', value: 'Known since antiquity' };
  }
  const names = Array.isArray(day.discoverers) ? day.discoverers.filter((n) => textOf(n) !== '') : [];
  let who = '';
  if (names.length === 1) {
    who = names[0];
  } else if (names.length === 2) {
    who = names[0] + ' and ' + names[1];
  } else if (names.length > 2) {
    who = names[0] + ' et al.';
  }
  if (year !== '' && who !== '' && (year + ', ' + who).length > CONFIG.factValueMaxChars && names.length > 1) {
    who = names[0] + ' et al.';
  }
  const value = [year, who].filter((s) => s !== '').join(', ');
  return value === '' ? null : { label: 'Discovered', value };
}

/**
 * Trend panel: one PubChem property across the periodic table, the day's element marked.
 * @param {object} day - day file with trend { label, unit, min, max, points: [[x, y]], mark: [x, y] | null, value }.
 * @returns {object|null} { type: "trend", label, unit, y_min, y_max, points, mark, value, axis_label, caption } or
 *   null when the trend block is missing or has no valid points.
 */
function trendPanel(day) {
  const t = day.trend;
  if (!isObject(t) || !Array.isArray(t.points) || textOf(t.label) === '') {
    return null;
  }
  const inBox = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isInteger(v) && v >= 0 && v <= CONFIG.trendBox);
  const points = t.points.filter(inBox);
  if (points.length === 0) {
    return null;
  }
  const unit = textOf(t.unit);
  const value = textOf(t.value) !== '' ? numberText(t.value) + (unit !== '' ? ' ' + unit : '') : null;
  return {
    type: 'trend',
    label: t.label,
    unit,
    y_min: numberText(t.min),
    y_max: numberText(t.max),
    points,
    mark: inBox(t.mark) ? t.mark : null,
    value,
    axis_label: unit !== '' ? t.label + ' (' + unit + ')' : t.label,
    caption: t.label + ' across the periodic table (PubChem)',
  };
}

/**
 * Orbital panel: the valence orbital grid as computed by the build.
 * @param {object} day - day file with orbital { label, n, l, zeff, size, extent_pm, rows }.
 * @returns {object|null} { type: "orbital", label: "3d, m = 0", size, extent_pm, rows, caption } or null.
 */
function orbitalPanel(day) {
  const o = day.orbital;
  if (!isObject(o) || !Array.isArray(o.rows) || !Number.isInteger(o.size) || o.rows.length !== o.size
    || o.rows.some((row) => typeof row !== 'string' || !/^[0-9a-f]+$/.test(row) || row.length !== o.size)) {
    return null;
  }
  return {
    type: 'orbital',
    label: textOf(o.label) + ', m = 0',
    size: o.size,
    extent_pm: o.extent_pm,
    rows: o.rows,
    caption: 'Hydrogen-like model with Slater Z_eff = ' + numberText(o.zeff) + ' (a model, not a measured density)',
  };
}

/**
 * Credit line.
 * @param {object|null} panel - the panel shown.
 * @returns {string} "PubChem . Wikidata (CC0) . Wikipedia (CC BY-SA)".
 */
function creditOf(panel) {
  const dot = ' ' + CONFIG.middot + ' ';
  const parts = [CONFIG.credit, 'Wikidata (CC0)', 'Wikipedia (CC BY-SA)'];
  return parts.join(dot);
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

/**
 * @returns {{ok: false, message: string}} the no-data output.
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
 * A number or numeric string as display text, negative sign as a true minus.
 * @param {*} value - number or string.
 * @returns {string} text, or "" when missing.
 */
function numberText(value) {
  let text = '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    text = String(value);
  } else if (typeof value === 'string' && /^-?[0-9]/.test(value.trim())) {
    text = value.trim();
  }
  return text.replace(/^-/, CONFIG.minus);
}

/**
 * Shorten the story: whole leading sentences if they fit `limit` (a sentence ends at ". ", "! " or "? " before a
 * capital letter or digit), else a cut at a word boundary with an ellipsis.
 * @param {string} text - story (at most two sentences from the build).
 * @param {number} limit - maximum characters (the ellipsis counts).
 * @returns {string} text of at most `limit` characters.
 */
function shortenStory(text, limit) {
  if (text.length <= limit) {
    return text;
  }
  const boundary = /[.!?](?=\s+[A-Z0-9])/g;
  let end = -1;
  let match = boundary.exec(text);
  while (match !== null && match.index + 1 <= limit) {
    end = match.index + 1;
    match = boundary.exec(text);
  }
  return end > 0 ? text.slice(0, end) : shorten(text, limit);
}

/**
 * Shorten text to `limit` characters at a word boundary, with an ellipsis.
 * @param {string} text - text.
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
  module.exports = {
    run, transform, pickDay, localParts, localMonthDay, buildOutput, platePoints, valenceBoxes, factsOf,
    trendPanel, orbitalPanel, anniversaryText, CONFIG,
  };
}
