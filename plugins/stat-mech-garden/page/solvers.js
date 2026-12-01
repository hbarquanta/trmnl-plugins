/*
  Stat-Mech Garden -- solvers (pure functions, no DOM).

  Inlined into plugin.html by scripts/inline-solvers.mjs at the marker in src/page.html,
  and loaded by Node tests through the CommonJS guard at the bottom.
  Keep this file pure ASCII and free of backslash-u escapes (L-10).

  Systems: Gray-Scott, Ising, DLA, Muller-Brown, Lennard-Jones 2D (spec order, sys = 0..4).
  All quantities are dimensionless unless a docstring says otherwise. Every run is seeded through
  mulberry32, so the same arguments give the same output.

  Exported API (arrays [x, y] are plain 2-element arrays; fields are row-major, index y * nx + x):
    mulberry32(seed) -> rng;  dayOfYear(y, m, d);  localParts(date, zone);  seedFor(date, zone)
    grayScottInit(nx, ny, rng, opts);  grayScottStep(state, F, k, steps, opts)
    grayScottRegime(seed);  grayScottRun(nx, ny, F, k, steps, seed, initOpts)
    ISING_TC;  ISING_T_RATIOS;  isingTemperatureRatio(seed)
    isingWolffStep(spins, nx, ny, pAdd, rng) -> cluster size
    isingRun(nx, ny, T, sweeps, seed, opts) -> { spins, flipped, meanAbsM, absM, ... }
    dlaRun(nx, ny, maxParticles, seed, opts) -> { order, count, rmax, ... };  dlaDimension(st)
    MB_A, MB_a, MB_b, MB_c, MB_X0, MB_Y0, MB_MINIMA, MB_SADDLES
    mullerBrownEnergy(x, y);  mullerBrownGradient(x, y) -> [dV/dx, dV/dy]
    mullerBrownMinimize(x, y, opts) -> { x, y, E, iters }
    mullerBrownSaddle(x, y, opts) -> { x, y, E, iters }
    stringMethod(start, end, opts) -> { path, energies, iters, imax }
    marchingSquares(field, nx, ny, level) -> [x1, y1, x2, y2, ...] in grid units
    ljInit(n, density, T, seed, opts);  ljForces(state) -> potential energy
    ljStep(state, steps) (NVE velocity Verlet);  ljEnergy(state) -> { potential, kinetic, total, T }
    ljPsi6(state, rCut) -> Float64Array of |psi6|;  ljRun(n, density, T, seed, opts)
*/

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------

/**
 * mulberry32 pseudo-random generator (32-bit state, period 2^32).
 * @param {number} seed  integer seed; only its low 32 bits are used.
 * @returns {function(): number}  generator; each call returns a float in [0, 1).
 */
function mulberry32(seed) {
  var state = seed >>> 0;
  return function () {
    state = (state + 0x6D2B79F5) >>> 0;
    var t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fallback IANA time zone when TRMNL does not give a valid one. */
var DEFAULT_ZONE = 'Europe/Vienna';

/**
 * Calendar day of the year.
 * @param {number} year   e.g. 2026
 * @param {number} month  1..12
 * @param {number} day    1..31
 * @returns {number}  1 for 1 January, up to 365 or 366 for 31 December.
 */
function dayOfYear(year, month, day) {
  var start = Date.UTC(year, 0, 1);
  var now = Date.UTC(year, month - 1, day);
  return Math.round((now - start) / 86400000) + 1;
}

/**
 * Local calendar date and hour of an instant in an IANA time zone.
 * An invalid or empty zone falls back to Europe/Vienna.
 * @param {Date} date    the instant
 * @param {string} zone  IANA zone name, e.g. "Europe/Vienna"
 * @returns {object}  fields year, month, day, hour, zone (numbers, zone a string):
 *   month 1..12, day 1..31, hour 0..23 (local wall-clock time), and the zone actually used.
 */
function localParts(date, zone) {
  var zones = [zone, DEFAULT_ZONE];
  for (var z = 0; z < zones.length; z++) {
    var name = zones[z];
    if (typeof name !== 'string' || !/^(UTC|[A-Za-z_]+\/[A-Za-z0-9_\/+-]+)$/.test(name)) continue;
    try {
      var fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: name, year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', hourCycle: 'h23'
      });
      var parts = {};
      fmt.formatToParts(date).forEach(function (p) { parts[p.type] = p.value; });
      return {
        year: +parts.year, month: +parts.month, day: +parts.day,
        hour: (+parts.hour) % 24, zone: name
      };
    } catch (e) { /* try the next zone */ }
  }
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), zone: 'UTC'
  };
}

/**
 * Render seed of the spec: seed = dayOfYear * 24 + localHour, in the given zone.
 * @param {Date} date    the instant of the render
 * @param {string} zone  IANA zone (trmnl.user.time_zone_iana); invalid falls back to Europe/Vienna
 * @returns {number}  integer seed, 24..8807 (1 January 00h .. 31 December 23h of a leap year).
 */
function seedFor(date, zone) {
  var p = localParts(date, zone);
  return dayOfYear(p.year, p.month, p.day) * 24 + p.hour;
}

// ---------------------------------------------------------------------------
// Gray-Scott reaction-diffusion
//   du/dt = Du lap(u) - u v^2 + F (1 - u)
//   dv/dt = Dv lap(v) + u v^2 - (F + k) v
// Lengths in grid spacings, time in steps of dt. Pearson (1993) used Du = 2e-5, Dv = 1e-5 on a
// 2.5 x 2.5 box with 256 points, i.e. Du = 0.21 per grid spacing squared; Du = 0.16, Dv = 0.08
// keeps his ratio Du/Dv = 2, so his (F, k) map applies and only the pattern length scale changes.
// ---------------------------------------------------------------------------

/** Gray-Scott constants of the spec: diffusion per grid spacing squared per step, step size. */
var GS_DU = 0.16;
var GS_DV = 0.08;
var GS_DT = 1;
/** Largest grid of the spec, in cells. */
var GS_MAX_NX = 200;
var GS_MAX_NY = 150;

/**
 * Named Pearson pattern classes with one example point (F, k) each.
 * Source: R. Munafo, "Pearson's Classification (Extended) of Gray-Scott System Parameter Values",
 * mrob.com/pub/comp/xmorphia/pearson-classes.html (examples per class, replotting J. E. Pearson,
 * Science 261, 189 (1993), Fig. 3, with corrections). The (F, k) pairs also lie on the grid of
 * Pearson's Fig. 3 (arXiv patt-sol/9304003). Names are short descriptions in our own words.
 * Left out: classes R and B (uniform end states), Munafo's later classes, and beta
 * (F = 0.014, k = 0.039; spatio-temporal chaos that reads as a flat grey mush in 16 greys).
 */
var GS_REGIMES = [
  { greek: 'alpha',   name: 'Spiral chaos',      F: 0.010, k: 0.047 },
  { greek: 'gamma',   name: 'Restless stripes',  F: 0.022, k: 0.051 },
  { greek: 'delta',   name: 'Turing holes',      F: 0.042, k: 0.059 },
  { greek: 'epsilon', name: 'Spot turmoil',      F: 0.018, k: 0.055 },
  { greek: 'zeta',    name: 'Pulsing spots',     F: 0.026, k: 0.059 },
  { greek: 'eta',     name: 'Worms and spots',   F: 0.034, k: 0.063 },
  { greek: 'theta',   name: 'Ring labyrinth',    F: 0.038, k: 0.061 },
  { greek: 'iota',    name: 'Hole molecules',    F: 0.046, k: 0.0594 },
  { greek: 'kappa',   name: 'Hedgerow maze',     F: 0.050, k: 0.063 },
  { greek: 'lambda',  name: 'Spot mitosis',      F: 0.034, k: 0.065 },
  { greek: 'mu',      name: 'Parallel worms',    F: 0.046, k: 0.065 }
];

/**
 * Initial Gray-Scott state: trivial state u = 1, v = 0, with random square patches set to
 * Pearson's perturbation (u, v) = (1/2, 1/4), then +-1 % multiplicative noise everywhere
 * (Pearson 1993 used one central 20 x 20 square; many small squares fill the grid within a few
 * thousand steps instead of 10,000-20,000).
 * @param {number} nx    grid width in cells (<= 200)
 * @param {number} ny    grid height in cells (<= 150)
 * @param {function(): number} rng  uniform [0, 1) generator, e.g. mulberry32(seed)
 * @param {object} [opts]  fields squares, size: number of squares (default 40) and their
 *   side in cells (default 6)
 * @returns {object}  GS state: nx, ny, u and v (Float64Array, length nx * ny), steps;
 *   fields stored row-major (index y * nx + x); steps = 0.
 */
function grayScottInit(nx, ny, rng, opts) {
  opts = opts || {};
  var squares = opts.squares === undefined ? 40 : opts.squares;
  var size = opts.size === undefined ? 6 : opts.size;
  var n = nx * ny;
  var u = new Float64Array(n);
  var v = new Float64Array(n);
  for (var i = 0; i < n; i++) { u[i] = 1; v[i] = 0; }
  for (var s = 0; s < squares; s++) {
    var x0 = Math.floor(rng() * nx);
    var y0 = Math.floor(rng() * ny);
    for (var dy = 0; dy < size; dy++) {
      for (var dx = 0; dx < size; dx++) {
        var j = ((y0 + dy) % ny) * nx + ((x0 + dx) % nx);   // periodic wrap
        u[j] = 0.5;
        v[j] = 0.25;
      }
    }
  }
  for (i = 0; i < n; i++) {
    u[i] *= 1 + 0.02 * (rng() - 0.5);
    v[i] *= 1 + 0.02 * (rng() - 0.5);
  }
  return { nx: nx, ny: ny, u: u, v: v, steps: 0 };
}

/**
 * Advance a Gray-Scott state in place by explicit (forward) Euler steps on a periodic grid with
 * the 5-point Laplacian (grid spacing 1).
 * @param {object} state  GS state from grayScottInit (nx, ny, u, v, steps)
 * @param {number} F      feed rate per step
 * @param {number} k      kill rate per step
 * @param {number} steps  number of Euler steps
 * @param {object} [opts]  fields Du, Dv, dt; defaults 0.16, 0.08, 1
 * @returns {object}  the same state, with state.steps increased by steps.
 */
function grayScottStep(state, F, k, steps, opts) {
  opts = opts || {};
  var Du = opts.Du === undefined ? GS_DU : opts.Du;
  var Dv = opts.Dv === undefined ? GS_DV : opts.Dv;
  var dt = opts.dt === undefined ? GS_DT : opts.dt;
  var nx = state.nx, ny = state.ny, n = nx * ny;
  var u = state.u, v = state.v;
  var u2 = state._u2 || new Float64Array(n);   // scratch buffers, kept between calls
  var v2 = state._v2 || new Float64Array(n);
  var Fk = F + k;
  for (var s = 0; s < steps; s++) {
    for (var y = 0; y < ny; y++) {
      var row = y * nx;
      var up = (y === 0 ? ny - 1 : y - 1) * nx;
      var dn = (y === ny - 1 ? 0 : y + 1) * nx;
      for (var x = 0; x < nx; x++) {
        var xl = x === 0 ? nx - 1 : x - 1;
        var xr = x === nx - 1 ? 0 : x + 1;
        var i = row + x;
        var ui = u[i], vi = v[i];
        var lapU = u[row + xl] + u[row + xr] + u[up + x] + u[dn + x] - 4 * ui;
        var lapV = v[row + xl] + v[row + xr] + v[up + x] + v[dn + x] - 4 * vi;
        var uvv = ui * vi * vi;
        u2[i] = ui + dt * (Du * lapU - uvv + F * (1 - ui));
        v2[i] = vi + dt * (Dv * lapV + uvv - Fk * vi);
      }
    }
    var tu = u; u = u2; u2 = tu;                 // swap buffers
    var tv = v; v = v2; v2 = tv;
  }
  state.u = u; state.v = v;
  state._u2 = u2; state._v2 = v2;
  state.steps += steps;
  return state;
}

/**
 * Pick today's Gray-Scott regime from the render seed.
 * @param {number} seed  render seed (seedFor)
 * @returns {object}  fields greek, name, F, k: one entry of GS_REGIMES.
 */
function grayScottRegime(seed) {
  var n = GS_REGIMES.length;
  return GS_REGIMES[((seed % n) + n) % n];
}

/**
 * Full Gray-Scott run: seeded initial state, then steps Euler steps.
 * @param {number} nx     grid width in cells
 * @param {number} ny     grid height in cells
 * @param {number} F      feed rate per step
 * @param {number} k      kill rate per step
 * @param {number} steps  number of Euler steps (dt = 1 each)
 * @param {number} seed   integer seed for mulberry32 (initial squares and noise)
 * @param {object} [initOpts]  passed to grayScottInit
 * @returns {object}  GS state (nx, ny, u, v, steps), see grayScottInit
 */
function grayScottRun(nx, ny, F, k, steps, seed, initOpts) {
  var state = grayScottInit(nx, ny, mulberry32(seed), initOpts);
  return grayScottStep(state, F, k, steps);
}

// ---------------------------------------------------------------------------
// Ising model, 2D square lattice, periodic, zero field
//   H = -J sum_<ij> s_i s_j,  s_i = +-1,  J = 1,  k_B = 1 (T in units of J / k_B)
// Wolff cluster updates (Wolff 1989): grow a cluster of equal spins, adding each aligned
// neighbour with probability p_add = 1 - exp(-2 J / T), then flip the whole cluster.
// ---------------------------------------------------------------------------

/** Onsager critical temperature of the square lattice, T_c = 2 / ln(1 + sqrt 2) (J / k_B). */
var ISING_TC = 2 / Math.log(1 + Math.SQRT2);
/** T / T_c values of the spec, chosen by the slot. */
var ISING_T_RATIOS = [0.9, 0.98, 1.0, 1.02, 1.2];

/**
 * Today's T / T_c from the render seed.
 * @param {number} seed  render seed (seedFor)
 * @returns {number}  one entry of ISING_T_RATIOS (seed mod 5).
 */
function isingTemperatureRatio(seed) {
  var n = ISING_T_RATIOS.length;
  return ISING_T_RATIOS[((seed % n) + n) % n];
}

/**
 * One Wolff cluster update in place on a periodic nx x ny lattice.
 * @param {Int8Array} spins  spins +1 / -1, row-major (index y * nx + x)
 * @param {number} nx    lattice width
 * @param {number} ny    lattice height
 * @param {number} pAdd  bond probability 1 - exp(-2 J / T)
 * @param {function(): number} rng  uniform [0, 1) generator
 * @param {Int32Array} [stack]  scratch of length nx * ny (allocated if missing)
 * @returns {number}  number of spins flipped (the cluster size, >= 1).
 */
function isingWolffStep(spins, nx, ny, pAdd, rng, stack) {
  var n = nx * ny;
  stack = stack || new Int32Array(n);
  var seedSite = Math.floor(rng() * n);
  var old = spins[seedSite];
  spins[seedSite] = -old;                 // flipped spins are never added again
  var top = 0, size = 1;
  stack[top++] = seedSite;
  while (top > 0) {
    var i = stack[--top];
    var x = i % nx, y = (i - x) / nx;
    var nb0 = y * nx + (x === 0 ? nx - 1 : x - 1);
    var nb1 = y * nx + (x === nx - 1 ? 0 : x + 1);
    var nb2 = (y === 0 ? ny - 1 : y - 1) * nx + x;
    var nb3 = (y === ny - 1 ? 0 : y + 1) * nx + x;
    if (spins[nb0] === old && rng() < pAdd) { spins[nb0] = -old; stack[top++] = nb0; size++; }
    if (spins[nb1] === old && rng() < pAdd) { spins[nb1] = -old; stack[top++] = nb1; size++; }
    if (spins[nb2] === old && rng() < pAdd) { spins[nb2] = -old; stack[top++] = nb2; size++; }
    if (spins[nb3] === old && rng() < pAdd) { spins[nb3] = -old; stack[top++] = nb3; size++; }
  }
  return size;
}

/**
 * Ising run: random start (infinite temperature), then Wolff updates until sweeps * N spins have
 * been flipped, then one sequential Metropolis sweep whose flips are recorded (for the grey
 * shading of the picture; a Wolff cluster at T < T_c is often most of the lattice, so it is not
 * used for that).
 * @param {number} nx      lattice width
 * @param {number} ny      lattice height
 * @param {number} T       temperature in J / k_B (e.g. 0.98 * ISING_TC)
 * @param {number} sweeps  Wolff work in units of N = nx * ny flipped spins
 * @param {number} seed    integer seed for mulberry32
 * @returns {object}  nx, ny, T, spins (Int8Array +-1, after the Metropolis sweep), flipped
 *   (Uint8Array, 1 where the Metropolis sweep flipped the spin), clusters (number of Wolff
 *   updates), absM (|m| per site at the end), meanAbsM (mean |m| per site, sampled once per
 *   sweep over the second half of the sweeps), samples (number of samples in meanAbsM).
 */
function isingRun(nx, ny, T, sweeps, seed) {
  var rng = mulberry32(seed);
  var n = nx * ny;
  var spins = new Int8Array(n);
  var i;
  for (i = 0; i < n; i++) spins[i] = rng() < 0.5 ? 1 : -1;
  var pAdd = 1 - Math.exp(-2 / T);
  var stack = new Int32Array(n);
  var flips = 0, clusters = 0, nextSample = n, sweepNo = 0;
  var sumAbsM = 0, samples = 0;
  while (flips < sweeps * n) {
    flips += isingWolffStep(spins, nx, ny, pAdd, rng, stack);
    clusters++;
    while (flips >= nextSample) {          // one sample per completed sweep
      sweepNo++;
      nextSample += n;
      if (sweepNo > sweeps / 2) {
        var m = 0;
        for (i = 0; i < n; i++) m += spins[i];
        sumAbsM += Math.abs(m) / n;
        samples++;
      }
    }
  }
  // One Metropolis sweep (sequential), recording which spins flip.
  var flipped = new Uint8Array(n);
  var boltz = [1, Math.exp(-4 / T), Math.exp(-8 / T)];   // dE = 0, 4, 8 (J)
  for (var y = 0; y < ny; y++) {
    for (var x = 0; x < nx; x++) {
      i = y * nx + x;
      var sum = spins[y * nx + (x === 0 ? nx - 1 : x - 1)] + spins[y * nx + (x === nx - 1 ? 0 : x + 1)] +
                spins[(y === 0 ? ny - 1 : y - 1) * nx + x] + spins[(y === ny - 1 ? 0 : y + 1) * nx + x];
      var dE = 2 * spins[i] * sum;          // energy change of flipping s_i (J)
      if (dE <= 0 || rng() < boltz[dE / 4]) { spins[i] = -spins[i]; flipped[i] = 1; }
    }
  }
  var mEnd = 0;
  for (i = 0; i < n; i++) mEnd += spins[i];
  return {
    nx: nx, ny: ny, T: T, spins: spins, flipped: flipped, clusters: clusters,
    absM: Math.abs(mEnd) / n, meanAbsM: samples ? sumAbsM / samples : Math.abs(mEnd) / n, samples: samples
  };
}

// ---------------------------------------------------------------------------
// Diffusion-limited aggregation (Witten and Sander 1981), on-lattice
// Walkers start on a circle around the cluster, step to one of the 4 lattice neighbours, and stick
// when one of their 8 neighbours is occupied. Two exact speed-ups for a random walk: far from the
// cluster a walker jumps to a uniform point on a circle that contains no cluster cell (first
// passage of a symmetric walk through a circle is uniform), and near it the same is done inside the
// empty Chebyshev square read from a capped distance map.
// ---------------------------------------------------------------------------

/**
 * Grow a DLA cluster from one seed cell at the grid centre.
 * @param {number} nx            grid width in cells
 * @param {number} ny            grid height in cells
 * @param {number} maxParticles  stop after this many cells (seed included)
 * @param {number} seed          integer seed for mulberry32
 * @param {object} [opts]  fields rStop (stop when the cluster radius reaches it, cells; default
 *   0.46 * min(nx, ny)), cap (distance-map cap, cells; default 12)
 * @returns {object}  nx, ny, cx, cy (seed cell), order (Int32Array, 0 = empty, k = k-th cell to
 *   stick, the seed is 1), count (cells in the cluster), rmax (largest distance of a cluster cell
 *   from the seed, cells), steps (walker moves made).
 */
function dlaRun(nx, ny, maxParticles, seed, opts) {
  opts = opts || {};
  var rStop = opts.rStop === undefined ? 0.46 * Math.min(nx, ny) : opts.rStop;
  var CAP = opts.cap === undefined ? 12 : opts.cap;
  var rng = mulberry32(seed);
  var n = nx * ny;
  var order = new Int32Array(n);
  var dist = new Uint8Array(n);             // Chebyshev distance to the cluster, capped at CAP
  for (var i = 0; i < n; i++) dist[i] = CAP;
  var cx = Math.floor(nx / 2), cy = Math.floor(ny / 2);
  var count = 0, rmax = 0, steps = 0;
  var TWO_PI = 2 * Math.PI;

  function stick(ix, iy) {
    count++;
    order[iy * nx + ix] = count;
    var r = Math.sqrt((ix - cx) * (ix - cx) + (iy - cy) * (iy - cy));
    if (r > rmax) rmax = r;
    var y0 = Math.max(0, iy - CAP), y1 = Math.min(ny - 1, iy + CAP);
    var x0 = Math.max(0, ix - CAP), x1 = Math.min(nx - 1, ix + CAP);
    for (var yy = y0; yy <= y1; yy++) {
      var dy = yy > iy ? yy - iy : iy - yy;
      for (var xx = x0; xx <= x1; xx++) {
        var dx = xx > ix ? xx - ix : ix - xx;
        var d = dx > dy ? dx : dy;
        var j = yy * nx + xx;
        if (d < dist[j]) dist[j] = d;
      }
    }
  }
  stick(cx, cy);

  // The walker must stay away from the grid edge while it moves on the lattice.
  var edge = Math.min(cx, cy, nx - 1 - cx, ny - 1 - cy) - 2;
  while (count < maxParticles && rmax < rStop && rmax + 6 < edge) {
    var rLaunch = rmax + 4;
    var rKill = Math.max(3 * rmax, rmax + 40);
    var a = rng() * TWO_PI;
    var wx = cx + rLaunch * Math.cos(a), wy = cy + rLaunch * Math.sin(a);   // off-lattice position
    var onLattice = false, ix = 0, iy = 0;
    for (;;) {
      steps++;
      if (!onLattice) {
        var ddx = wx - cx, ddy = wy - cy;
        var r = Math.sqrt(ddx * ddx + ddy * ddy);
        if (r > rKill) {                    // lost: relaunch
          a = rng() * TWO_PI;
          wx = cx + rLaunch * Math.cos(a); wy = cy + rLaunch * Math.sin(a);
          continue;
        }
        if (r > rmax + 3) {                 // empty disc of radius r - rmax - 2 around the walker
          var jump = r - rmax - 2;
          a = rng() * TWO_PI;
          wx += jump * Math.cos(a); wy += jump * Math.sin(a);
          continue;
        }
        ix = Math.round(wx); iy = Math.round(wy);
        onLattice = true;
      }
      var k = iy * nx + ix;
      var d = dist[k];
      if (d <= 1) { stick(ix, iy); break; }   // an 8-neighbour is occupied
      if (d >= 3) {                           // empty square of half-width d - 1: jump in it
        var rr = d - 1;
        a = rng() * TWO_PI;
        ix = Math.round(ix + rr * Math.cos(a)); iy = Math.round(iy + rr * Math.sin(a));
      } else {
        var u = rng();
        if (u < 0.25) ix++; else if (u < 0.5) ix--; else if (u < 0.75) iy++; else iy--;
      }
      var ex = ix - cx, ey = iy - cy;
      if (ex * ex + ey * ey > (rmax + 3) * (rmax + 3)) { wx = ix; wy = iy; onLattice = false; }
    }
  }
  return { nx: nx, ny: ny, cx: cx, cy: cy, order: order, count: count, rmax: rmax, steps: steps };
}

/**
 * Mass-radius estimate of the fractal dimension: least-squares slope of ln N(r) against ln r,
 * where N(r) counts cluster cells within distance r of the seed, for r from rmax / 10 to rmax / 2
 * (12 log-spaced radii).
 * @param {object} st  DLA result (dlaRun)
 * @returns {number}  D_f estimate (about 1.7 for DLA in 2D; 2 for a filled disc).
 */
function dlaDimension(st) {
  var rLo = Math.max(2, st.rmax / 10), rHi = st.rmax / 2, K = 12;
  var hist = new Float64Array(Math.ceil(st.rmax) + 2);
  for (var i = 0; i < st.order.length; i++) {
    if (!st.order[i]) continue;
    var x = i % st.nx - st.cx, y = Math.floor(i / st.nx) - st.cy;
    hist[Math.ceil(Math.sqrt(x * x + y * y))] += 1;
  }
  for (i = 1; i < hist.length; i++) hist[i] += hist[i - 1];   // N(r) for integer r
  var sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (var k = 0; k < K; k++) {
    var r = Math.floor(rLo * Math.pow(rHi / rLo, k / (K - 1)));
    var lx = Math.log(r), ly = Math.log(hist[r]);
    sx += lx; sy += ly; sxx += lx * lx; sxy += lx * ly;
  }
  return (K * sxy - sx * sy) / (K * sxx - sx * sx);
}

// ---------------------------------------------------------------------------
// Muller-Brown potential (K. Muller and L. D. Brown, Theor. Chim. Acta 53, 75 (1979))
//   V(x, y) = sum_i A_i exp[a_i (x - x0_i)^2 + b_i (x - x0_i)(y - y0_i) + c_i (y - y0_i)^2]
// Parameters and critical points as quoted by M. Breden and C. Kuehn, "Rigorous validation of
// stochastic transition paths", arXiv:1804.10171 (2019), Sec. 3 (parameters) and Sec. 5.2
// (validated minima and saddles, 15 digits; rounded here). Energies in the paper's units.
// ---------------------------------------------------------------------------

var MB_A = [-200, -100, -170, 15];
var MB_a = [-1, -1, -6.5, 0.7];
var MB_b = [0, 0, 11, 0.6];
var MB_c = [-10, -10, -6.5, 0.7];
var MB_X0 = [1, 0, -0.5, -1];
var MB_Y0 = [0, 0.5, 1.5, 1];
/** Minima (deepest first) and saddles of the source, [x, y]. */
var MB_MINIMA = [[-0.558224, 1.441726], [0.623499, 0.028038], [-0.050011, 0.466694]];
var MB_SADDLES = [[-0.822002, 0.624313], [0.212487, 0.292988]];

/**
 * Muller-Brown potential energy.
 * @param {number} x  coordinate (dimensionless)
 * @param {number} y  coordinate (dimensionless)
 * @returns {number}  V(x, y), e.g. about -146.70 at the deepest minimum.
 */
function mullerBrownEnergy(x, y) {
  var v = 0;
  for (var i = 0; i < 4; i++) {
    var dx = x - MB_X0[i], dy = y - MB_Y0[i];
    v += MB_A[i] * Math.exp(MB_a[i] * dx * dx + MB_b[i] * dx * dy + MB_c[i] * dy * dy);
  }
  return v;
}

/**
 * Gradient of the Muller-Brown potential.
 * @param {number} x  coordinate
 * @param {number} y  coordinate
 * @returns {number[]}  [dV/dx, dV/dy] (energy per unit length).
 */
function mullerBrownGradient(x, y) {
  var gx = 0, gy = 0;
  for (var i = 0; i < 4; i++) {
    var dx = x - MB_X0[i], dy = y - MB_Y0[i];
    var e = MB_A[i] * Math.exp(MB_a[i] * dx * dx + MB_b[i] * dx * dy + MB_c[i] * dy * dy);
    gx += e * (2 * MB_a[i] * dx + MB_b[i] * dy);
    gy += e * (MB_b[i] * dx + 2 * MB_c[i] * dy);
  }
  return [gx, gy];
}

/** Hessian of V by central differences of the analytic gradient; [[Vxx, Vxy], [Vxy, Vyy]]. */
function mullerBrownHessian(x, y) {
  var h = 1e-6;
  var gxp = mullerBrownGradient(x + h, y), gxm = mullerBrownGradient(x - h, y);
  var gyp = mullerBrownGradient(x, y + h), gym = mullerBrownGradient(x, y - h);
  var xx = (gxp[0] - gxm[0]) / (2 * h), yy = (gyp[1] - gym[1]) / (2 * h);
  var xy = 0.5 * ((gxp[1] - gxm[1]) + (gyp[0] - gym[0])) / (2 * h);
  return [[xx, xy], [xy, yy]];
}

/**
 * Local minimum by steepest descent with a capped step, from a start point.
 * @param {number} x  start x
 * @param {number} y  start y
 * @param {object} [opts]  fields step (descent factor, length per unit gradient; default 1e-4),
 *   maxMove (largest move per iteration; default 0.01), tol (stop when |grad| < tol; default
 *   1e-8), maxIter (default 200000)
 * @returns {object}  x, y, E (energy there), iters.
 */
function mullerBrownMinimize(x, y, opts) {
  opts = opts || {};
  var step = opts.step || 1e-4, maxMove = opts.maxMove || 0.01;
  var tol = opts.tol || 1e-8, maxIter = opts.maxIter || 200000;
  var it;
  for (it = 0; it < maxIter; it++) {
    var g = mullerBrownGradient(x, y);
    var gn = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
    if (gn < tol) break;
    var s = Math.min(step, maxMove / gn);
    x -= s * g[0]; y -= s * g[1];
  }
  return { x: x, y: y, E: mullerBrownEnergy(x, y), iters: it };
}

/**
 * Stationary point (minimum or saddle) by Newton iteration on grad V = 0 from a nearby start;
 * converges to the saddle when started close to one (e.g. at MB_SADDLES).
 * @param {number} x  start x
 * @param {number} y  start y
 * @param {object} [opts]  fields tol (|grad| stop; default 1e-10), maxIter (default 50)
 * @returns {object}  x, y, E, iters.
 */
function mullerBrownSaddle(x, y, opts) {
  opts = opts || {};
  var tol = opts.tol || 1e-10, maxIter = opts.maxIter || 50;
  var it;
  for (it = 0; it < maxIter; it++) {
    var g = mullerBrownGradient(x, y);
    if (Math.sqrt(g[0] * g[0] + g[1] * g[1]) < tol) break;
    var H = mullerBrownHessian(x, y);
    var det = H[0][0] * H[1][1] - H[0][1] * H[1][0];
    if (det === 0) break;
    x -= (H[1][1] * g[0] - H[0][1] * g[1]) / det;
    y -= (-H[1][0] * g[0] + H[0][0] * g[1]) / det;
  }
  return { x: x, y: y, E: mullerBrownEnergy(x, y), iters: it };
}

/**
 * Simplified string method (E, Ren and Vanden-Eijnden, J. Chem. Phys. 126, 164103 (2007)):
 * images move down the full gradient, then are redistributed to equal arc length along the
 * piecewise-linear string. The end images stay fixed (put them on minima).
 * @param {number[]} start  [x, y] of the first end
 * @param {number[]} end    [x, y] of the other end
 * @param {object} [opts]  fields images (default 100), step (length per unit gradient; default
 *   2e-4), maxMove (largest image move per iteration; default 0.005), iters (default 3000),
 *   tol (stop when the largest image move of an iteration is below tol; default 1e-7),
 *   via (optional [x, y]: the initial string goes start -> via -> end instead of straight)
 * @returns {object}  path (array of [x, y], images in order), energies (V at each image),
 *   iters (iterations done), imax (index of the highest image).
 */
function stringMethod(start, end, opts) {
  opts = opts || {};
  var M = opts.images || 100;
  var step = opts.step || 2e-4, maxMove = opts.maxMove || 0.005;
  var maxIt = opts.iters || 3000, tol = opts.tol || 1e-7;
  var px = new Float64Array(M), py = new Float64Array(M);
  var nodes = opts.via ? [start, opts.via, end] : [start, end];
  // Initial string: uniform in the parameter along the given polyline, then reparametrised.
  for (var i = 0; i < M; i++) {
    var t = i / (M - 1) * (nodes.length - 1);
    var seg = Math.min(Math.floor(t), nodes.length - 2), f = t - seg;
    px[i] = nodes[seg][0] + f * (nodes[seg + 1][0] - nodes[seg][0]);
    py[i] = nodes[seg][1] + f * (nodes[seg + 1][1] - nodes[seg][1]);
  }
  var s = new Float64Array(M), qx = new Float64Array(M), qy = new Float64Array(M);
  function reparam() {
    s[0] = 0;
    for (var j = 1; j < M; j++) s[j] = s[j - 1] + Math.hypot(px[j] - px[j - 1], py[j] - py[j - 1]);
    var L = s[M - 1], k = 1;
    qx[0] = px[0]; qy[0] = py[0]; qx[M - 1] = px[M - 1]; qy[M - 1] = py[M - 1];
    for (j = 1; j < M - 1; j++) {
      var target = L * j / (M - 1);
      while (k < M - 1 && s[k] < target) k++;
      var w = (target - s[k - 1]) / ((s[k] - s[k - 1]) || 1);
      qx[j] = px[k - 1] + w * (px[k] - px[k - 1]);
      qy[j] = py[k - 1] + w * (py[k] - py[k - 1]);
    }
    for (j = 0; j < M; j++) { px[j] = qx[j]; py[j] = qy[j]; }
  }
  reparam();
  var it;
  for (it = 0; it < maxIt; it++) {
    var moved = 0;
    for (i = 1; i < M - 1; i++) {
      var g = mullerBrownGradient(px[i], py[i]);
      var gn = Math.sqrt(g[0] * g[0] + g[1] * g[1]);
      var sc = Math.min(step, maxMove / (gn || 1));
      var ox = px[i], oy = py[i];
      px[i] -= sc * g[0]; py[i] -= sc * g[1];
      moved = Math.max(moved, Math.hypot(px[i] - ox, py[i] - oy));
    }
    reparam();
    if (moved < tol) { it++; break; }
  }
  var path = [], energies = [], imax = 0;
  for (i = 0; i < M; i++) {
    path.push([px[i], py[i]]);
    energies.push(mullerBrownEnergy(px[i], py[i]));
    if (energies[i] > energies[imax]) imax = i;
  }
  return { path: path, energies: energies, iters: it, imax: imax };
}

/**
 * Marching squares: line segments of the iso-line field = level on a regular grid, with linear
 * interpolation along cell edges. Saddle cells (cases 5 and 10) are split by the cell mean.
 * @param {Float64Array} field  values, row-major, nx * ny (index j * nx + i)
 * @param {number} nx     grid points along x
 * @param {number} ny     grid points along y
 * @param {number} level  iso value
 * @returns {number[]}  flat list x1, y1, x2, y2, ... of segment ends in grid units (point (i, j)
 *   is grid node i, j).
 */
function marchingSquares(field, nx, ny, level) {
  var out = [];
  function lerp(a, b) { return (level - a) / (b - a); }
  for (var j = 0; j < ny - 1; j++) {
    for (var i = 0; i < nx - 1; i++) {
      var v0 = field[j * nx + i], v1 = field[j * nx + i + 1];
      var v2 = field[(j + 1) * nx + i + 1], v3 = field[(j + 1) * nx + i];
      var c = (v0 > level ? 1 : 0) | (v1 > level ? 2 : 0) | (v2 > level ? 4 : 0) | (v3 > level ? 8 : 0);
      if (c === 0 || c === 15) continue;
      // Edge points: bottom (0-1), right (1-2), top (3-2), left (0-3).
      var B = [i + lerp(v0, v1), j], R = [i + 1, j + lerp(v1, v2)];
      var T = [i + lerp(v3, v2), j + 1], Lf = [i, j + lerp(v0, v3)];
      var segs;
      switch (c) {
        case 1: case 14: segs = [Lf, B]; break;
        case 2: case 13: segs = [B, R]; break;
        case 3: case 12: segs = [Lf, R]; break;
        case 4: case 11: segs = [R, T]; break;
        case 6: case 9: segs = [B, T]; break;
        case 7: case 8: segs = [Lf, T]; break;
        case 5: case 10:
          var centreHigh = (v0 + v1 + v2 + v3) / 4 > level;
          if ((c === 5) === centreHigh) segs = [Lf, T, B, R];
          else segs = [Lf, B, R, T];
          break;
      }
      for (var q = 0; q < segs.length; q += 2) {
        out.push(segs[q][0], segs[q][1], segs[q + 1][0], segs[q + 1][1]);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lennard-Jones fluid in 2D, reduced units (sigma = epsilon = m = k_B = 1)
//   V(r) = 4 [r^-12 - r^-6] - V(r_c) for r < r_c = 2.5 (energy-shifted), 0 beyond
// Periodic rectangular box, velocity-Verlet, Verlet neighbour list with skin.
// psi6_j = (1 / N_j) sum_k exp(6 i theta_jk) over neighbours k closer than rCut.
// ---------------------------------------------------------------------------

var LJ_RC = 2.5;
var LJ_DT = 0.005;
var LJ_SKIN = 0.4;

/**
 * Initial LJ state: particles on a jittered square grid filling a periodic box of the given
 * aspect, Gaussian velocities rescaled to temperature T with zero total momentum. Forces are
 * computed, so ljStep can be called at once.
 * @param {number} n        number of particles
 * @param {number} density  number density N / (Lx Ly) (sigma^-2)
 * @param {number} T        initial temperature (epsilon / k_B)
 * @param {number} seed     integer seed for mulberry32
 * @param {object} [opts]  fields aspect (Lx / Ly; default 1), dt (default 0.005), rc (default 2.5)
 * @returns {object}  LJ state: n, Lx, Ly (sigma), x, y, vx, vy, fx, fy (Float64Array), dt, rc,
 *   pot (potential energy, epsilon), steps (0), rng.
 */
function ljInit(n, density, T, seed, opts) {
  opts = opts || {};
  var aspect = opts.aspect || 1;
  var rng = mulberry32(seed);
  var area = n / density;
  var Ly = Math.sqrt(area / aspect), Lx = aspect * Ly;
  var cols = Math.ceil(Math.sqrt(n * aspect)), rows = Math.ceil(n / cols);
  var st = {
    n: n, Lx: Lx, Ly: Ly, dt: opts.dt || LJ_DT, rc: opts.rc || LJ_RC, steps: 0, rng: rng,
    x: new Float64Array(n), y: new Float64Array(n), vx: new Float64Array(n), vy: new Float64Array(n),
    fx: new Float64Array(n), fy: new Float64Array(n), pot: 0
  };
  // Choose n of the cols * rows sites at random (partial Fisher-Yates).
  var sites = [];
  for (var s = 0; s < cols * rows; s++) sites.push(s);
  for (var i = 0; i < n; i++) {
    var j = i + Math.floor(rng() * (sites.length - i));
    var tmp = sites[i]; sites[i] = sites[j]; sites[j] = tmp;
    var c = sites[i] % cols, r = Math.floor(sites[i] / cols);
    st.x[i] = (c + 0.5 + 0.1 * (rng() - 0.5)) * Lx / cols;
    st.y[i] = (r + 0.5 + 0.1 * (rng() - 0.5)) * Ly / rows;
    // Box-Muller normal deviates.
    var u1 = rng() || 1e-12, u2 = rng();
    var rad = Math.sqrt(-2 * Math.log(u1));
    st.vx[i] = rad * Math.cos(2 * Math.PI * u2);
    st.vy[i] = rad * Math.sin(2 * Math.PI * u2);
  }
  ljRemoveDrift(st);
  ljRescale(st, T);
  ljForces(st);
  return st;
}

/** Remove the centre-of-mass velocity (in place). */
function ljRemoveDrift(st) {
  var mx = 0, my = 0, n = st.n;
  for (var i = 0; i < n; i++) { mx += st.vx[i]; my += st.vy[i]; }
  mx /= n; my /= n;
  for (i = 0; i < n; i++) { st.vx[i] -= mx; st.vy[i] -= my; }
}

/**
 * Rescale velocities so the kinetic temperature is T (2D, N - 1 momentum-free particles:
 * T = sum v^2 / (2 (N - 1))).
 * @param {object} st  LJ state
 * @param {number} T   target temperature (epsilon / k_B)
 */
function ljRescale(st, T) {
  var ke2 = 0, n = st.n;
  for (var i = 0; i < n; i++) ke2 += st.vx[i] * st.vx[i] + st.vy[i] * st.vy[i];
  var Tnow = ke2 / (2 * (n - 1));
  var f = Tnow > 0 ? Math.sqrt(T / Tnow) : 0;
  for (i = 0; i < n; i++) { st.vx[i] *= f; st.vy[i] *= f; }
}

/** Build the Verlet neighbour list (pairs within rc + skin) with a cell grid. */
function ljBuildList(st) {
  var n = st.n, Lx = st.Lx, Ly = st.Ly, rl = st.rc + LJ_SKIN, rl2 = rl * rl;
  var ncx = Math.max(3, Math.floor(Lx / rl)), ncy = Math.max(3, Math.floor(Ly / rl));
  var head = new Int32Array(ncx * ncy).fill(-1), next = new Int32Array(n);
  for (var i = 0; i < n; i++) {
    // wrap into the box
    st.x[i] -= Lx * Math.floor(st.x[i] / Lx);
    st.y[i] -= Ly * Math.floor(st.y[i] / Ly);
    var cxI = Math.min(ncx - 1, Math.floor(st.x[i] / Lx * ncx));
    var cyI = Math.min(ncy - 1, Math.floor(st.y[i] / Ly * ncy));
    var cell = cyI * ncx + cxI;
    next[i] = head[cell]; head[cell] = i;
  }
  var pi = [], pj = [];
  for (var cy = 0; cy < ncy; cy++) {
    for (var cx = 0; cx < ncx; cx++) {
      for (var i1 = head[cy * ncx + cx]; i1 >= 0; i1 = next[i1]) {
        for (var oy = -1; oy <= 1; oy++) {
          for (var ox = -1; ox <= 1; ox++) {
            var c2 = ((cy + oy + ncy) % ncy) * ncx + ((cx + ox + ncx) % ncx);
            for (var j = head[c2]; j >= 0; j = next[j]) {
              if (j <= i1) continue;
              var dx = st.x[i1] - st.x[j], dy = st.y[i1] - st.y[j];
              dx -= Lx * Math.round(dx / Lx); dy -= Ly * Math.round(dy / Ly);
              if (dx * dx + dy * dy < rl2) { pi.push(i1); pj.push(j); }
            }
          }
        }
      }
    }
  }
  // With at least 3 cells per side, the 3 x 3 stencil visits each neighbouring cell once, but a
  // pair can still be found twice through two images when a side has exactly 3 cells; drop
  // duplicates.
  var seen = {}, PI = [], PJ = [];
  for (var q = 0; q < pi.length; q++) {
    var key = pi[q] * n + pj[q];
    if (seen[key]) continue;
    seen[key] = 1; PI.push(pi[q]); PJ.push(pj[q]);
  }
  st.pi = Int32Array.from(PI); st.pj = Int32Array.from(PJ);
  st.x0 = Float64Array.from(st.x); st.y0 = Float64Array.from(st.y);
}

/**
 * Forces and potential energy (in place: st.fx, st.fy, st.pot). Rebuilds the neighbour list when
 * a particle has moved more than half the skin since the last build.
 * @param {object} st  LJ state
 * @returns {number}  potential energy (epsilon), shifted potential, minimum image.
 */
function ljForces(st) {
  var n = st.n, Lx = st.Lx, Ly = st.Ly, i;
  var rebuild = !st.pi;
  if (!rebuild) {
    var lim = (LJ_SKIN / 2) * (LJ_SKIN / 2);
    for (i = 0; i < n; i++) {
      var ddx = st.x[i] - st.x0[i], ddy = st.y[i] - st.y0[i];
      if (ddx * ddx + ddy * ddy > lim) { rebuild = true; break; }
    }
  }
  if (rebuild) ljBuildList(st);
  var fx = st.fx, fy = st.fy, x = st.x, y = st.y;
  for (i = 0; i < n; i++) { fx[i] = 0; fy[i] = 0; }
  var rc2 = st.rc * st.rc;
  var irc6 = 1 / (rc2 * rc2 * rc2), vShift = 4 * (irc6 * irc6 - irc6);
  var pot = 0, pi = st.pi, pj = st.pj, np = pi.length;
  for (var q = 0; q < np; q++) {
    var a = pi[q], b = pj[q];
    var dx = x[a] - x[b], dy = y[a] - y[b];
    dx -= Lx * Math.round(dx / Lx); dy -= Ly * Math.round(dy / Ly);
    var r2 = dx * dx + dy * dy;
    if (r2 >= rc2) continue;
    var ir2 = 1 / r2, ir6 = ir2 * ir2 * ir2;
    pot += 4 * (ir6 * ir6 - ir6) - vShift;
    var f = 24 * ir2 * (2 * ir6 * ir6 - ir6);    // |F| / r
    fx[a] += f * dx; fy[a] += f * dy; fx[b] -= f * dx; fy[b] -= f * dy;
  }
  st.pot = pot;
  return pot;
}

/**
 * Velocity-Verlet integration at constant energy (NVE), in place.
 * @param {object} st     LJ state (ljInit)
 * @param {number} steps  number of time steps of st.dt (default 0.005, reduced time)
 * @returns {object}  the same state, st.steps increased.
 */
function ljStep(st, steps) {
  var n = st.n, dt = st.dt, h = 0.5 * dt;
  var x = st.x, y = st.y, vx = st.vx, vy = st.vy, fx = st.fx, fy = st.fy;
  for (var s = 0; s < steps; s++) {
    for (var i = 0; i < n; i++) {
      vx[i] += h * fx[i]; vy[i] += h * fy[i];
      x[i] += dt * vx[i]; y[i] += dt * vy[i];
    }
    ljForces(st);
    for (i = 0; i < n; i++) { vx[i] += h * fx[i]; vy[i] += h * fy[i]; }
  }
  st.steps += steps;
  return st;
}

/**
 * Energies of an LJ state (uses st.pot from the last force call).
 * @param {object} st  LJ state
 * @returns {object}  potential, kinetic, total (epsilon), T (kinetic temperature, epsilon / k_B).
 */
function ljEnergy(st) {
  var ke = 0;
  for (var i = 0; i < st.n; i++) ke += 0.5 * (st.vx[i] * st.vx[i] + st.vy[i] * st.vy[i]);
  return { potential: st.pot, kinetic: ke, total: st.pot + ke, T: ke / (st.n - 1) };
}

/**
 * Local hexatic order |psi6_j| of every particle.
 * @param {object} st    LJ state
 * @param {number} [rCut]  neighbour distance (sigma; default 1.5, first minimum of g(r))
 * @returns {Float64Array}  |psi6_j| in [0, 1]; 0 for a particle without neighbours.
 */
function ljPsi6(st, rCut) {
  rCut = rCut || 1.5;
  var n = st.n, re = new Float64Array(n), im = new Float64Array(n), cnt = new Int32Array(n);
  var r2c = rCut * rCut;
  for (var a = 0; a < n; a++) {
    for (var b = a + 1; b < n; b++) {
      var dx = st.x[b] - st.x[a], dy = st.y[b] - st.y[a];
      dx -= st.Lx * Math.round(dx / st.Lx); dy -= st.Ly * Math.round(dy / st.Ly);
      if (dx * dx + dy * dy >= r2c) continue;
      var th = 6 * Math.atan2(dy, dx), c = Math.cos(th), s = Math.sin(th);
      re[a] += c; im[a] += s; cnt[a]++;
      re[b] += c; im[b] += s; cnt[b]++;      // 6 (theta + pi) = 6 theta mod 2 pi
    }
  }
  var out = new Float64Array(n);
  for (a = 0; a < n; a++) out[a] = cnt[a] ? Math.sqrt(re[a] * re[a] + im[a] * im[a]) / cnt[a] : 0;
  return out;
}

/**
 * Full LJ run: start hot (melt), quench by velocity rescaling to the target T, then NVE.
 * @param {number} n        number of particles
 * @param {number} density  number density (sigma^-2)
 * @param {number} T        target temperature of the quench (epsilon / k_B)
 * @param {number} seed     integer seed for mulberry32
 * @param {object} [opts]  fields aspect (Lx / Ly), Thot (melt temperature; default 1.0),
 *   meltSteps (default 1000), quenchSteps (default 4000), nveSteps (default 1000),
 *   rescaleEvery (steps between rescalings; default 10). The quench lowers the rescaling
 *   target linearly from Thot to T over the first half of quenchSteps, then holds T.
 * @returns {object}  LJ state plus psi6 (Float64Array), e0 and e1 (total energy at start and end
 *   of the NVE phase, epsilon), drift ((e1 - e0) / |e0|), Tnve (mean kinetic T in the NVE phase).
 */
function ljRun(n, density, T, seed, opts) {
  opts = opts || {};
  var Thot = opts.Thot === undefined ? 1.0 : opts.Thot;
  var melt = opts.meltSteps === undefined ? 1000 : opts.meltSteps;
  var quench = opts.quenchSteps === undefined ? 4000 : opts.quenchSteps;
  var nve = opts.nveSteps === undefined ? 1000 : opts.nveSteps;
  var every = opts.rescaleEvery || 10;
  var st = ljInit(n, density, Thot, seed, { aspect: opts.aspect });
  var s;
  for (s = 0; s < melt; s += every) { ljStep(st, every); ljRescale(st, Thot); }
  for (s = 0; s < quench; s += every) {
    var f = Math.min(1, s / (0.5 * quench));
    ljStep(st, every);
    ljRescale(st, Thot + f * (T - Thot));
  }
  ljForces(st);
  var e0 = ljEnergy(st).total, tSum = 0, tN = 0;
  for (s = 0; s < nve; s += every) { ljStep(st, every); tSum += ljEnergy(st).T; tN++; }
  var e1 = ljEnergy(st).total;
  st.e0 = e0; st.e1 = e1; st.drift = (e1 - e0) / Math.abs(e0); st.Tnve = tN ? tSum / tN : T;
  st.psi6 = ljPsi6(st);
  return st;
}

if (typeof module !== 'undefined') {
  module.exports = {
    mulberry32: mulberry32,
    DEFAULT_ZONE: DEFAULT_ZONE,
    dayOfYear: dayOfYear,
    localParts: localParts,
    seedFor: seedFor,
    GS_DU: GS_DU,
    GS_DV: GS_DV,
    GS_DT: GS_DT,
    GS_MAX_NX: GS_MAX_NX,
    GS_MAX_NY: GS_MAX_NY,
    GS_REGIMES: GS_REGIMES,
    grayScottInit: grayScottInit,
    grayScottStep: grayScottStep,
    grayScottRegime: grayScottRegime,
    grayScottRun: grayScottRun,
    ISING_TC: ISING_TC,
    ISING_T_RATIOS: ISING_T_RATIOS,
    isingTemperatureRatio: isingTemperatureRatio,
    isingWolffStep: isingWolffStep,
    isingRun: isingRun,
    dlaRun: dlaRun,
    dlaDimension: dlaDimension,
    MB_A: MB_A,
    MB_a: MB_a,
    MB_b: MB_b,
    MB_c: MB_c,
    MB_X0: MB_X0,
    MB_Y0: MB_Y0,
    MB_MINIMA: MB_MINIMA,
    MB_SADDLES: MB_SADDLES,
    mullerBrownEnergy: mullerBrownEnergy,
    mullerBrownGradient: mullerBrownGradient,
    mullerBrownHessian: mullerBrownHessian,
    mullerBrownMinimize: mullerBrownMinimize,
    mullerBrownSaddle: mullerBrownSaddle,
    stringMethod: stringMethod,
    marchingSquares: marchingSquares,
    LJ_RC: LJ_RC,
    LJ_DT: LJ_DT,
    ljInit: ljInit,
    ljRemoveDrift: ljRemoveDrift,
    ljRescale: ljRescale,
    ljForces: ljForces,
    ljStep: ljStep,
    ljEnergy: ljEnergy,
    ljPsi6: ljPsi6,
    ljRun: ljRun
  };
}
