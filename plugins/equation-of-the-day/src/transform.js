// Transform for the TRMNL plugin "Equation of the Day".
// Input: IDX_0 = the day file of today's UTC date, IDX_1 = the day file of tomorrow's UTC date
// (data/days/MM-DD.json: name, field, year, who, tex, symbols, hook, plot hint, story; each a parsed object,
// { data: "<json text>" } or missing), plus trmnl.user.time_zone_iana. The older single-file input (the day file
// itself, or { data }) is still accepted.
// Output: of the day file whose date is the local date, the text fields plus the plot hint computed into polylines in a 1000 x 600 box (screen coordinates,
// y grows downward), at most 4500 bytes as JSON.
// Spec: docs/specs/equation-of-the-day.md

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
const CONFIG = {
  failureMessage: 'No equation today',
  defaultZone: 'Europe/Vienna', // IANA zone when trmnl.user.time_zone_iana is missing or invalid
  undatedDistance: 367, // days; a file without a valid date loses to any dated one (but is shown when alone)
  credit: 'Wikidata (CC0) ' + String.fromCharCode(183) + ' Wikipedia (CC BY-SA)',
  maxOutputBytes: 4500, // bytes of JSON.stringify(output) in UTF-8
  boxWidth: 1000, // plot box width in box units (x 0..1000, left to right)
  boxHeight: 600, // plot box height in box units (y 0..600, top to bottom)
  boxPad: 20, // box units kept free on every side of the curves
  maxLines: 4, // polylines per plot (spec limit)
  maxPointsPerLine: 120, // points per polyline (spec limit)
  pointsPerLine: 80, // points per polyline at the first size stage
  pointSteps: [60, 40, 30, 20], // points per polyline tried, in order, when the output is too large
  maxSymbols: 5, // rows of the symbol table
  storyMaxSentences: 2,
  storyMaxChars: 260, // characters; the ellipsis counts
  storyShrinkStepChars: 20, // characters; story limit reduction if the output is too large
  storyMinChars: 60,
  // Words whose final "." does not end a sentence (compared lower case, without the final dot).
  abbreviations: ['e.g', 'i.e', 'etc', 'approx', 'ca', 'c', 'vs', 'cf', 'al', 'st', 'dr', 'mr', 'mrs', 'ms', 'no', 'nos',
    'fig', 'inc', 'ltd', 'co', 'corp', 'prof', 'sr', 'jr', 'u.s', 'u.k', 'vol', 'ed', 'mt', 'ft'],
  ellipsis: String.fromCharCode(8230), // horizontal ellipsis
  rk4: { dt: 0.01, maxSteps: 20000 }, // time step (dimensionless model time) and step cap for the phase systems
  bifurcation: { transient: 400, rangeDefault: [2.8, 4.0], x0: 0.5 }, // iterations discarded; growth rate r range
};

// Days in each month of a leap year (02-29 is a valid date of the day files).
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Physical constants (SI) for the Planck curve.
const PLANCK_H = 6.62607015e-34; // J s
const LIGHT_C = 2.99792458e8; // m / s
const BOLTZMANN_K = 1.380649e-23; // J / K

/**
 * Planck's law: spectral radiance per wavelength.
 * @param {number} wavelengthMicrometres - wavelength in micrometres.
 * @param {number} temperatureKelvin - temperature in K.
 * @returns {number} spectral radiance in W / (m^2 sr m) (0 where the exponential overflows).
 */
function planck(wavelengthMicrometres, temperatureKelvin) {
  const lambda = wavelengthMicrometres * 1e-6; // m
  const exponent = (PLANCK_H * LIGHT_C) / (lambda * BOLTZMANN_K * temperatureKelvin);
  if (exponent > 700) {
    return 0;
  }
  return (2 * PLANCK_H * LIGHT_C * LIGHT_C) / (lambda ** 5) / Math.expm1(exponent);
}

// Named functions for `{ kind: "function", expr, x }`. Each entry: default x range, valid x domain (the hint's
// range is clipped to it), axis labels (short plain text) and one or more curves y = f(x). Units in the labels.
const FUNCTIONS = {
  // N(t) = N0 exp(-t / tau), time in units of the lifetime tau.
  exp_decay: { x: [0, 5], domain: [-Infinity, Infinity], xlabel: 't / tau', ylabel: 'N / N0',
    curves: [(t) => Math.exp(-t)] },
  // Normal density with sigma = 1.
  gaussian: { x: [-4, 4], domain: [-Infinity, Infinity], xlabel: 'x / sigma', ylabel: 'density',
    curves: [(x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)] },
  // sin(2 pi t / T), time in periods.
  sine: { x: [0, 2], domain: [-Infinity, Infinity], xlabel: 't / T', ylabel: 'amplitude',
    curves: [(t) => Math.sin(2 * Math.PI * t)] },
  // Underdamped oscillator, damping ratio 0.1, time in undamped periods.
  damped_oscillator: { x: [0, 6], domain: [0, Infinity], xlabel: 't / T', ylabel: 'x / x0',
    curves: [(t) => {
      const zeta = 0.1; // damping ratio
      const omega = 2 * Math.PI; // rad per period
      const omegaDamped = omega * Math.sqrt(1 - zeta * zeta);
      return Math.exp(-zeta * omega * t) * Math.cos(omegaDamped * t);
    }] },
  // Planck spectra at 3000, 4000 and 5000 K, wavelength in micrometres.
  blackbody: { x: [0.1, 3], domain: [0.05, 100], xlabel: 'wavelength / ' + String.fromCharCode(181) + 'm', ylabel: 'spectral radiance',
    curves: [3000, 4000, 5000].map((kelvin) => (um) => planck(um, kelvin)) },
  // Maxwell-Boltzmann speed distribution, speed in units of sqrt(kT / m).
  maxwell_boltzmann: { x: [0, 5], domain: [0, Infinity], xlabel: 'speed / sqrt(kT/m)', ylabel: 'probability density',
    curves: [(v) => Math.sqrt(2 / Math.PI) * v * v * Math.exp(-0.5 * v * v)] },
  // k / A = exp(-Ea / (R T)) with Ea / R = 3000 K, temperature in K.
  arrhenius: { x: [150, 1000], domain: [1, Infinity], xlabel: 'T / K', ylabel: 'k / A',
    curves: [(kelvin) => Math.exp(-3000 / kelvin)] },
  // Logistic growth N / K = 1 / (1 + exp(-r t)), time in units of 1 / r.
  logistic: { x: [-6, 6], domain: [-Infinity, Infinity], xlabel: 'r t', ylabel: 'N / K',
    curves: [(t) => 1 / (1 + Math.exp(-t))] },
  // F proportional to 1 / r^2, distance in arbitrary units.
  inverse_square: { x: [0.5, 5], domain: [0.1, Infinity], xlabel: 'distance r', ylabel: 'F (1/r^2)',
    curves: [(r) => 1 / (r * r)] },
  // v / Vmax = S / (Km + S), substrate concentration in units of Km.
  michaelis_menten: { x: [0, 10], domain: [0, Infinity], xlabel: '[S] / Km', ylabel: 'v / Vmax',
    curves: [(s) => s / (1 + s)] },
  // Lorentz factor gamma = 1 / sqrt(1 - (v/c)^2).
  lorentz_gamma: { x: [0, 0.99], domain: [0, 0.995], xlabel: 'v / c', ylabel: 'gamma',
    curves: [(beta) => 1 / Math.sqrt(1 - beta * beta)] },
  // Harmonic potential V = k x^2 / 2, in units of k = 1.
  harmonic_well: { x: [-2, 2], domain: [-Infinity, Infinity], xlabel: 'x', ylabel: 'V(x)',
    curves: [(x) => 0.5 * x * x] },
  // Particle in a box: psi_n(x) = sin(n pi x / L) drawn at its level E_n proportional to n^2, n = 1..3.
  particle_in_box: { x: [0, 1], domain: [0, 1], xlabel: 'x / L', ylabel: 'E_n + psi_n',
    curves: [1, 2, 3].map((n) => (x) => n * n + 0.8 * Math.sin(n * Math.PI * x)) },
};

// Phase systems for `{ kind: "phase", system }`: right-hand side d(x, y)/dt, start points, integration end.
// stop: "turn" = one full turn around `centre`; "box" = leave |x| <= xLimit; "time" = run to tMax.
const PHASE_SYSTEMS = {
  // Prey x and predators y with all four rates = 1 (equilibrium at (1, 1)); closed orbits.
  lotka_volterra: { xlabel: 'prey', ylabel: 'predators', tMax: 40, stop: 'turn', centre: [1, 1],
    rhs: (x, y) => [x - x * y, x * y - y],
    starts: [[1, 0.7], [1, 0.45], [1, 0.25]] },
  // Pendulum theta'' = -sin(theta) in units of sqrt(g / L): two librations and two rotations.
  pendulum: { xlabel: 'angle (rad)', ylabel: 'angular velocity', tMax: 40, stop: 'turn', centre: [0, 0],
    xLimit: Math.PI,
    rhs: (theta, omega) => [omega, -Math.sin(theta)],
    starts: [[0, 1], [0, 1.7], [-Math.PI, 0.8], [Math.PI, -0.8]] },
  // Van der Pol oscillator with mu = 1: spirals onto the limit cycle from inside and outside.
  van_der_pol: { xlabel: 'x', ylabel: 'dx/dt', tMax: 14, stop: 'time',
    rhs: (x, y) => [y, 1 * (1 - x * x) * y - x],
    starts: [[0.2, 0], [0, 4], [0, -4]] }, // outside starts on the y axis, where the flow is gentle
};

// Discrete maps for `{ kind: "map", system }`.
const MAP_SYSTEMS = {
  logistic_bifurcation: { xlabel: 'growth rate r', ylabel: 'population x' },
};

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
 * Pick the day file for the local date and turn it into merge variables. Never throws.
 * @param {object} input - { IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }; IDX_k is a day file object,
 *   { data: "<json text>" | object } or missing. Without IDX_0 and IDX_1 the input itself is the only candidate
 *   (the day file, or { data }), as before 2026-12-02.
 * @param {Date} [now] - the current instant (injectable for tests); sets the local date.
 * @returns {object} { ok: true, name, field, year, who, tex, symbols: [[tex, meaning]], hook, story,
 *   plot: { lines: [[[x, y], ...]], xlabel, ylabel } | null, credit } (plot in box units, integers),
 *   or { ok: false, message }.
 */
function transform(input, now = new Date()) {
  try {
    return buildOutput(input, now);
  } catch (error) {
    return failureOutput();
  }
}

/**
 * Compute a plot hint into polylines in the 0..1000 x 0..600 box (screen coordinates: y grows downward,
 * so a rising curve has decreasing y). Never throws.
 * @param {object} hint - { kind: "function", expr, x: [a, b] } | { kind: "phase", system } |
 *   { kind: "map", system, x: [rMin, rMax] }.
 * @param {number} [pointsPerLine] - points per polyline (capped at 120).
 * @returns {{lines: number[][][], xlabel: string, ylabel: string}|null} at most 4 lines of integer [x, y] points;
 *   a map also carries dots: true (the points are samples, not a path). null for an unknown or bad hint.
 */
function plotLines(hint, pointsPerLine = CONFIG.pointsPerLine) {
  try {
    const count = Math.max(2, Math.min(CONFIG.maxPointsPerLine, Math.floor(Number(pointsPerLine)) || CONFIG.pointsPerLine));
    if (!isObject(hint)) {
      return null;
    }
    if (hint.kind === 'function') {
      return functionPlot(hint, count);
    }
    if (hint.kind === 'phase') {
      return phasePlot(hint, count);
    }
    if (hint.kind === 'map') {
      return mapPlot(hint, count);
    }
    return null;
  } catch (error) {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------------------------

/**
 * Assemble the output object within the size budget (may throw; transform() catches).
 * Stages: full story; shorter story (down to storyMinChars); fewer plot points; no plot; failure.
 * @param {object} input - raw plugin input.
 * @param {Date} now - current instant (sets the local date).
 * @returns {object} output object.
 */
function buildOutput(input, now) {
  const safeInput = isObject(input) ? input : {};
  const user = isObject(safeInput.trmnl) && isObject(safeInput.trmnl.user) ? safeInput.trmnl.user : {};
  const polled = 'IDX_0' in safeInput || 'IDX_1' in safeInput;
  const candidates = polled ? [safeInput.IDX_0, safeInput.IDX_1] : [safeInput];
  const chosen = pickDay(candidates.map(unwrap), localMonthDay(now, user.time_zone_iana));
  if (chosen === null) {
    return failureOutput();
  }
  const day = parseDay(chosen);
  const story = collapse(textOf(day.story));

  const fits = (output) => utf8Bytes(JSON.stringify(output)) <= CONFIG.maxOutputBytes;

  let plot = day.plot === null ? null : plotLines(day.plot, CONFIG.pointsPerLine);
  let limit = CONFIG.storyMaxChars;
  let output = assemble(day, story, limit, plot);
  while (!fits(output) && limit > CONFIG.storyMinChars) {
    limit = Math.max(CONFIG.storyMinChars, limit - CONFIG.storyShrinkStepChars);
    output = assemble(day, story, limit, plot);
  }
  for (const points of CONFIG.pointSteps) {
    if (fits(output) || plot === null) {
      break;
    }
    plot = plotLines(day.plot, points);
    output = assemble(day, story, limit, plot);
  }
  if (!fits(output)) {
    output = assemble(day, story, limit, null);
  }
  return fits(output) ? output : failureOutput();
}

/**
 * Combine the fields into the output object (key order as in the spec).
 * @param {object} day - parsed day file.
 * @param {string} story - collapsed Wikipedia extract.
 * @param {number} storyLimit - maximum story characters.
 * @param {object|null} plot - computed plot.
 * @returns {object} output object.
 */
function assemble(day, story, storyLimit, plot) {
  return {
    ok: true,
    name: day.name,
    field: day.field,
    year: day.year,
    who: day.who,
    tex: day.tex,
    symbols: day.symbols,
    hook: day.hook,
    story: shortenStory(story, storyLimit),
    plot,
    credit: CONFIG.credit,
  };
}

/**
 * Output when no equation can be shown.
 * @returns {{ok: boolean, message: string}} failure object.
 */
function failureOutput() {
  return { ok: false, message: CONFIG.failureMessage };
}

/**
 * Choose the day file whose date equals the local date; if none does, the one closest to it (days on a
 * leap-year circle, a tie goes to the first); a file without a valid date counts as farther than any dated one;
 * a missing file or one without name and tex is skipped. Never throws.
 * @param {Array<object|null>} days - candidate day files in input order (IDX_0, IDX_1).
 * @param {string} localDate - local date "MM-DD".
 * @returns {object|null} the chosen day file, or null if no candidate has an equation.
 */
function pickDay(days, localDate) {
  try {
    const target = dayIndex(localDate);
    let best = null;
    let bestDistance = Infinity;
    (Array.isArray(days) ? days : []).forEach((day) => {
      if (!isObject(day) || textOf(day.name).trim() === '' || textOf(day.tex).trim() === '') {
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
 * Local date as "MM-DD" in an IANA zone (CONFIG.defaultZone when missing or invalid).
 * @param {Date} now - the instant.
 * @param {*} zone - IANA zone name.
 * @returns {string} "MM-DD".
 */
function localMonthDay(now, zone) {
  let timeZone = CONFIG.defaultZone;
  try {
    if (typeof zone === 'string' && zone.trim() !== '') {
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
      timeZone = zone;
    }
  } catch (error) {
    timeZone = CONFIG.defaultZone;
  }
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, month: '2-digit', day: '2-digit' }).formatToParts(now);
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
 * Read the day file from the input (object itself or { data: text | object }) and validate it.
 * @param {object} input - raw plugin input.
 * @returns {object} { name, field, year, who, tex, symbols, hook, story, plot } with plot = hint or null.
 * @throws {Error} if name or tex is missing.
 */
function parseDay(input) {
  let source = input;
  if (typeof input.data === 'string') {
    source = JSON.parse(input.data);
  } else if (isObject(input.data)) {
    source = input.data;
  }
  if (!isObject(source)) {
    throw new Error('no day file');
  }
  const name = textOf(source.name).trim();
  const tex = textOf(source.tex).trim();
  if (name === '' || tex === '') {
    throw new Error('name or tex missing');
  }
  const rawSymbols = Array.isArray(source.symbols) ? source.symbols : [];
  const symbols = rawSymbols
    .filter((pair) => Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string')
    .slice(0, CONFIG.maxSymbols)
    .map((pair) => [pair[0], pair[1]]);
  const year = Number.isFinite(source.year) || typeof source.year === 'string' ? source.year : '';
  return {
    name,
    field: textOf(source.field),
    year,
    who: textOf(source.who),
    tex,
    symbols,
    hook: textOf(source.hook),
    story: source.story,
    plot: isObject(source.plot) ? source.plot : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Plots
// ---------------------------------------------------------------------------------------------

/**
 * Sample a named function (or its curve family) evenly over its x range.
 * @param {object} hint - { kind: "function", expr, x: [a, b] } (x optional; clipped to the function's domain).
 * @param {number} count - points per line.
 * @returns {object|null} plot or null for an unknown id or an empty range.
 */
function functionPlot(hint, count) {
  if (typeof hint.expr !== 'string' || !Object.prototype.hasOwnProperty.call(FUNCTIONS, hint.expr)) {
    return null;
  }
  const spec = FUNCTIONS[hint.expr];
  let range = spec.x;
  if (Array.isArray(hint.x) && hint.x.length === 2 && Number.isFinite(hint.x[0]) && Number.isFinite(hint.x[1])
    && hint.x[0] < hint.x[1]) {
    range = hint.x;
  }
  const low = Math.max(range[0], spec.domain[0]);
  const high = Math.min(range[1], spec.domain[1]);
  if (!(low < high)) {
    return null;
  }
  const series = spec.curves.slice(0, CONFIG.maxLines).map((curve) => {
    const points = [];
    for (let i = 0; i < count; i += 1) {
      const x = low + ((high - low) * i) / (count - 1);
      const y = curve(x);
      if (Number.isFinite(y)) {
        points.push([x, y]);
      }
    }
    return points;
  });
  return scalePlot(series, spec.xlabel, spec.ylabel, { includeZero: true, xRange: [low, high] });
}

/**
 * Integrate a phase system from its start points with fixed-step RK4 and subsample each trajectory.
 * @param {object} hint - { kind: "phase", system }.
 * @param {number} count - points per line.
 * @returns {object|null} plot or null for an unknown system.
 */
function phasePlot(hint, count) {
  if (typeof hint.system !== 'string' || !Object.prototype.hasOwnProperty.call(PHASE_SYSTEMS, hint.system)) {
    return null;
  }
  const spec = PHASE_SYSTEMS[hint.system];
  const series = spec.starts.slice(0, CONFIG.maxLines).map((start) => subsample(trajectory(spec, start), count));
  return scalePlot(series, spec.xlabel, spec.ylabel, { includeZero: false });
}

/**
 * One trajectory by fixed-step RK4 (model time units, step CONFIG.rk4.dt).
 * @param {object} spec - phase system entry.
 * @param {number[]} start - [x0, y0].
 * @returns {number[][]} states [x, y] from the start to the stop condition.
 */
function trajectory(spec, start) {
  const dt = CONFIG.rk4.dt;
  const steps = Math.min(CONFIG.rk4.maxSteps, Math.ceil(spec.tMax / dt));
  let state = [start[0], start[1]];
  const states = [state];
  let turned = 0; // radians swept around the centre (stop "turn")
  let angle = spec.stop === 'turn' ? Math.atan2(state[1] - spec.centre[1], state[0] - spec.centre[0]) : 0;
  for (let step = 0; step < steps; step += 1) {
    const next = rk4Step(spec.rhs, state, dt);
    if (!Number.isFinite(next[0]) || !Number.isFinite(next[1])) {
      break;
    }
    if (spec.xLimit !== undefined && Math.abs(next[0]) > spec.xLimit) {
      break; // a pendulum rotation leaves the [-pi, pi] window
    }
    states.push(next);
    state = next;
    if (spec.stop === 'turn') {
      const newAngle = Math.atan2(state[1] - spec.centre[1], state[0] - spec.centre[0]);
      let delta = newAngle - angle;
      if (delta > Math.PI) {
        delta -= 2 * Math.PI;
      } else if (delta < -Math.PI) {
        delta += 2 * Math.PI;
      }
      turned += delta;
      angle = newAngle;
      if (Math.abs(turned) >= 2 * Math.PI) {
        states.push([start[0], start[1]]); // close the orbit exactly
        break;
      }
    }
  }
  return states;
}

/**
 * One classical Runge-Kutta step for a 2D autonomous system.
 * @param {function(number, number): number[]} rhs - (x, y) -> [dx/dt, dy/dt].
 * @param {number[]} state - [x, y].
 * @param {number} dt - time step (model units).
 * @returns {number[]} state after dt.
 */
function rk4Step(rhs, state, dt) {
  const [x, y] = state;
  const k1 = rhs(x, y);
  const k2 = rhs(x + 0.5 * dt * k1[0], y + 0.5 * dt * k1[1]);
  const k3 = rhs(x + 0.5 * dt * k2[0], y + 0.5 * dt * k2[1]);
  const k4 = rhs(x + dt * k3[0], y + dt * k3[1]);
  return [
    x + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
    y + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
  ];
}

/**
 * Pick `count` evenly spaced elements, always keeping the first and the last.
 * @param {Array} items - input list.
 * @param {number} count - wanted number (>= 2).
 * @returns {Array} at most `count` elements.
 */
function subsample(items, count) {
  if (items.length <= count) {
    return items.slice();
  }
  const picked = [];
  for (let i = 0; i < count; i += 1) {
    picked.push(items[Math.round((i * (items.length - 1)) / (count - 1))]);
  }
  return picked;
}

/**
 * Coarse bifurcation diagram of the logistic map x -> r x (1 - x): for each r, the attractor sampled
 * after a transient; line k holds the k-th smallest of the samples, so periodic branches stay connected.
 * @param {object} hint - { kind: "map", system, x: [rMin, rMax] } (x optional, clipped to 0..4).
 * @param {number} count - r values (= points per line).
 * @returns {object|null} plot with dots: true, or null for an unknown system.
 */
function mapPlot(hint, count) {
  if (typeof hint.system !== 'string' || !Object.prototype.hasOwnProperty.call(MAP_SYSTEMS, hint.system)) {
    return null;
  }
  const spec = MAP_SYSTEMS[hint.system];
  let range = CONFIG.bifurcation.rangeDefault;
  if (Array.isArray(hint.x) && hint.x.length === 2 && Number.isFinite(hint.x[0]) && Number.isFinite(hint.x[1])
    && hint.x[0] < hint.x[1]) {
    range = hint.x;
  }
  const low = Math.max(0, range[0]);
  const high = Math.min(4, range[1]);
  if (!(low < high)) {
    return null;
  }
  const series = Array.from({ length: CONFIG.maxLines }, () => []);
  for (let i = 0; i < count; i += 1) {
    const r = low + ((high - low) * i) / (count - 1);
    let x = CONFIG.bifurcation.x0;
    for (let n = 0; n < CONFIG.bifurcation.transient; n += 1) {
      x = r * x * (1 - x);
    }
    const samples = [];
    for (let k = 0; k < CONFIG.maxLines; k += 1) {
      x = r * x * (1 - x);
      samples.push(x);
    }
    samples.sort((a, b) => a - b);
    samples.forEach((value, k) => series[k].push([r, value]));
  }
  const plot = scalePlot(series, spec.xlabel, spec.ylabel, { includeZero: true, xRange: [low, high], yRange: [0, 1] });
  if (plot !== null) {
    plot.dots = true;
  }
  return plot;
}

/**
 * Map data series into the box (shared scale for all lines), round to integers, drop repeated points.
 * @param {number[][][]} series - lines of [x, y] in data units.
 * @param {string} xlabel - x axis label.
 * @param {string} ylabel - y axis label.
 * @param {{includeZero: boolean, xRange?: number[], yRange?: number[]}} options - y axis includes 0 when all
 *   values share a sign; fixed ranges override the data extent.
 * @returns {object|null} { lines, xlabel, ylabel } or null if no finite point is left.
 */
function scalePlot(series, xlabel, ylabel, options) {
  const lines = series.map((line) => line.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])))
    .filter((line) => line.length > 0)
    .slice(0, CONFIG.maxLines);
  if (lines.length === 0) {
    return null;
  }
  const all = [].concat(...lines);
  let xMin = options.xRange ? options.xRange[0] : Math.min(...all.map((p) => p[0]));
  let xMax = options.xRange ? options.xRange[1] : Math.max(...all.map((p) => p[0]));
  let yMin = options.yRange ? options.yRange[0] : Math.min(...all.map((p) => p[1]));
  let yMax = options.yRange ? options.yRange[1] : Math.max(...all.map((p) => p[1]));
  if (options.includeZero && !options.yRange) {
    yMin = Math.min(yMin, 0);
    yMax = Math.max(yMax, 0);
  }
  if (!(xMax > xMin)) {
    xMin -= 1;
    xMax += 1;
  }
  if (!(yMax > yMin)) {
    yMin -= 1;
    yMax += 1;
  }
  const pad = CONFIG.boxPad;
  const width = CONFIG.boxWidth - 2 * pad;
  const height = CONFIG.boxHeight - 2 * pad;
  const scaled = lines.map((line) => {
    const out = [];
    line.forEach((p) => {
      const sx = clamp(Math.round(pad + ((p[0] - xMin) / (xMax - xMin)) * width), 0, CONFIG.boxWidth);
      const sy = clamp(Math.round(CONFIG.boxHeight - pad - ((p[1] - yMin) / (yMax - yMin)) * height), 0, CONFIG.boxHeight);
      const last = out[out.length - 1];
      if (!last || last[0] !== sx || last[1] !== sy) {
        out.push([sx, sy]);
      }
    });
    return out.slice(0, CONFIG.maxPointsPerLine);
  });
  return { lines: scaled, xlabel, ylabel };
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

// ---------------------------------------------------------------------------------------------
// Story (same sentence rule as Molecule of the Day)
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

// CommonJS export: TRMNL's serverless Node runtime prepends `require('fs')` to this file and calls
// run(input), so the file must not be an ES module. Node's ESM import still sees these names (tests).
if (typeof module !== 'undefined') {
  module.exports = { run, transform, plotLines, pickDay, localMonthDay };
}
