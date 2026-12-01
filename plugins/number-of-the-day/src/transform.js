// Transform for the TRMNL plugin "Number of the Day".
// Input: IDX_0 = the OEIS day file (data/oeis/NNN.json), IDX_1 = the prime-race file (data/prime-race.json),
// each a parsed object, { data: "<json text>" } or missing, plus trmnl.user.time_zone_iana.
// Output: today's number n (day of the year in the local zone) with its properties, an Ulam spiral around it,
// the OEIS line when the day file matches n, and on prime days Chebyshev's prime race; at most 4500 bytes as JSON.
// Spec: docs/specs/number-of-the-day.md

// ---------------------------------------------------------------------------------------------
// CONFIG: every knob in one place.
// ---------------------------------------------------------------------------------------------
const CONFIG = {
  defaultZone: 'Europe/Vienna',
  failureMessage: 'No number today',
  creditOeis: 'OEIS (CC BY-SA 4.0)',
  creditNone: '', // credit line when no OEIS data is shown (everything else is computed here)
  maxOutputBytes: 4500, // bytes of JSON.stringify(output) in UTF-8
  minDay: 1, // day of the year range
  maxDay: 366,
  spiralMinSize: 15, // cells per side of the Ulam spiral (odd)
  spiralMaxSize: 21,
  maxFacts: 3,
  maxOeisTop: 3, // sequences shown from the OEIS day file
  maxOeisNameChars: 80,
  maxRacePoints: 200, // points kept from the race file before thinning for the size budget
  minRacePoints: 25, // below this the race is dropped instead of thinned further
  times: String.fromCharCode(215), // multiplication sign
  ellipsis: String.fromCharCode(8230), // horizontal ellipsis
  // Kicker and hook priority, rarest first (spec "Rules").
  priority: ['perfect', 'factorial', 'fibonacci', 'powerOfTwo', 'square', 'triangular', 'twinPrime', 'prime', 'palindrome'],
  kickers: {
    perfect: 'Perfect number',
    factorial: 'Factorial',
    fibonacci: 'Fibonacci number',
    powerOfTwo: 'Power of two',
    square: 'Square number',
    triangular: 'Triangular number',
    twinPrime: 'Twin prime',
    prime: 'Prime',
    palindrome: 'Palindrome',
    abundant: 'Abundant number', // fallback kickers when no property of the list holds
    deficient: 'Deficient number',
  },
  // Short names of the properties for the "Also" fact.
  alsoNames: {
    perfect: 'perfect',
    factorial: 'factorial',
    fibonacci: 'Fibonacci',
    powerOfTwo: 'power of two',
    square: 'square',
    cube: 'cube',
    triangular: 'triangular',
    palindrome: 'palindrome',
  },
};

// ---------------------------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------------------------

/**
 * Entry point called by TRMNL.
 * @param {object} input - { IDX_0: OEIS day file, IDX_1: prime-race file, trmnl: { user: { time_zone_iana } } }.
 * @returns {object} merge variables for the Liquid markup.
 */
function run(input) {
  return transform(input, new Date());
}

/**
 * Number of the day with properties, Ulam spiral, OEIS line and prime race. Never throws.
 * @param {object} input - { IDX_0, IDX_1 } (each an object, { data: "<json text>" } or missing),
 *   plus trmnl.user.time_zone_iana.
 * @param {Date} [now] - the current instant (injectable for tests).
 * @returns {object} { ok: true, n, name, kicker, symbol_tex, hook, facts: [{label, value}],
 *   oeis: {count (null = too many to count), top} | null,
 *   spiral: {size, cells: [[x, y]], mark: [x, y]} (cell coordinates 0..size-1, y downwards),
 *   race: {points: [[x, y]], first_lead, lead_count} | null, credit }, or { ok: false, message }.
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
  const n = dayOfYear(now, zone);
  const props = properties(n);

  const oeis = parseOeis(unwrap(safeInput.IDX_0), n);
  const race = props.prime ? parseRace(unwrap(safeInput.IDX_1)) : null;

  const base = {
    ok: true,
    n: n,
    name: numberName(n),
    kicker: kicker(n),
    symbol_tex: symbolTex(n),
    hook: hookOf(n, props),
    facts: factsOf(n, props),
  };
  const spiral = ulamSpiral(n);

  // Size budget: full race, thinned race, no OEIS names, no race.
  let output = assemble(base, oeis, spiral, race);
  let currentRace = race;
  while (tooLarge(output) && currentRace !== null && currentRace.points.length > CONFIG.minRacePoints) {
    currentRace = thinRace(currentRace);
    output = assemble(base, oeis, spiral, currentRace);
  }
  if (tooLarge(output) && oeis !== null) {
    output = assemble(base, { count: oeis.count, top: [] }, spiral, currentRace);
  }
  if (tooLarge(output)) {
    output = assemble(base, oeis, spiral, null);
  }
  return tooLarge(output) ? failureOutput() : output;
}

/**
 * Combine the parts into the output object in the spec's field order.
 * @param {object} base - n, name, kicker, symbol_tex, hook, facts.
 * @param {object|null} oeis - { count, top } or null.
 * @param {object} spiral - { size, cells, mark }.
 * @param {object|null} race - { points, first_lead, lead_count } or null.
 * @returns {object} output object.
 */
function assemble(base, oeis, spiral, race) {
  return {
    ok: true,
    n: base.n,
    name: base.name,
    kicker: base.kicker,
    symbol_tex: base.symbol_tex,
    hook: base.hook,
    facts: base.facts,
    oeis: oeis,
    spiral: spiral,
    race: race,
    credit: oeis !== null ? CONFIG.creditOeis : CONFIG.creditNone,
  };
}

/**
 * @param {object} output - candidate output.
 * @returns {boolean} true if its JSON exceeds the byte budget.
 */
function tooLarge(output) {
  return utf8Bytes(JSON.stringify(output)) > CONFIG.maxOutputBytes;
}

/**
 * Output when no number can be shown.
 * @returns {{ok: boolean, message: string}} failure object.
 */
function failureOutput() {
  return { ok: false, message: CONFIG.failureMessage };
}

// ---------------------------------------------------------------------------------------------
// Input files
// ---------------------------------------------------------------------------------------------

/**
 * Unwrap one polled file: a parsed object, or { data: "<json text>" | object }.
 * @param {*} value - IDX_k entry of the input.
 * @returns {object|null} the parsed file or null if missing or unreadable.
 */
function unwrap(value) {
  if (!isObject(value)) {
    return null;
  }
  if (typeof value.data === 'string') {
    try {
      const parsed = JSON.parse(value.data);
      return isObject(parsed) ? parsed : null;
    } catch (error) {
      return null;
    }
  }
  if (isObject(value.data)) {
    return value.data;
  }
  return value;
}

/**
 * Validate the OEIS day file; it counts only if its n is today's n.
 * @param {object|null} file - { n, count, top: [{ a, name }] }; count null = OEIS reported too many to count.
 * @param {number} n - today's number.
 * @returns {object|null} { count (integer or null), top: [{ a, name }] } or null.
 */
function parseOeis(file, n) {
  if (file === null || Number(file.n) !== n) {
    return null;
  }
  const count = file.count === null ? null : Number(file.count);
  if (count !== null && (!Number.isInteger(count) || count < 0)) {
    return null;
  }
  const rawTop = Array.isArray(file.top) ? file.top : [];
  const top = [];
  for (const entry of rawTop) {
    if (top.length >= CONFIG.maxOeisTop) {
      break;
    }
    if (isObject(entry) && typeof entry.a === 'string' && /^A\d{6,7}$/.test(entry.a) && typeof entry.name === 'string') {
      top.push({ a: entry.a, name: shorten(collapse(entry.name), CONFIG.maxOeisNameChars) });
    }
  }
  return { count: count, top: top };
}

/**
 * Validate the prime-race file.
 * @param {object|null} file - { points: [[x, y]], first_lead, lead_count } (x a bound, y = pi(x;4,3) - pi(x;4,1)).
 * @returns {object|null} { points, first_lead, lead_count } or null.
 */
function parseRace(file) {
  if (file === null || !Array.isArray(file.points)) {
    return null;
  }
  const points = file.points
    .filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
    .map((point) => [point[0], point[1]]);
  const firstLead = Number(file.first_lead);
  const leadCount = Number(file.lead_count);
  if (points.length < CONFIG.minRacePoints || !Number.isFinite(firstLead) || !Number.isFinite(leadCount)) {
    return null;
  }
  return { points: thinTo(points, CONFIG.maxRacePoints), first_lead: firstLead, lead_count: leadCount };
}

/**
 * Halve the number of race points (keeps the last point).
 * @param {object} race - { points, first_lead, lead_count }.
 * @returns {object} race with about half the points.
 */
function thinRace(race) {
  return { points: thinTo(race.points, Math.ceil(race.points.length / 2)), first_lead: race.first_lead, lead_count: race.lead_count };
}

/**
 * Keep at most `count` points, evenly spread, always including the last one.
 * @param {Array} points - list of points.
 * @param {number} count - maximum points to keep.
 * @returns {Array} thinned list.
 */
function thinTo(points, count) {
  if (points.length <= count) {
    return points.slice();
  }
  const kept = [];
  const stride = points.length / count;
  for (let k = 1; k <= count; k += 1) {
    kept.push(points[Math.round(k * stride) - 1]);
  }
  return kept;
}

// ---------------------------------------------------------------------------------------------
// Number theory (pure helpers, exported for tests)
// ---------------------------------------------------------------------------------------------

/**
 * Primality by trial division.
 * @param {number} n - integer.
 * @returns {boolean} true if n is prime (false for n < 2 and non-integers).
 */
function isPrime(n) {
  if (!Number.isInteger(n) || n < 2) {
    return false;
  }
  if (n % 2 === 0) {
    return n === 2;
  }
  for (let d = 3; d * d <= n; d += 2) {
    if (n % d === 0) {
      return false;
    }
  }
  return true;
}

/**
 * Prime factorisation by trial division.
 * @param {number} n - positive integer.
 * @returns {Array<[number, number]>} [[prime, exponent]] in increasing order; [] for n = 1 or invalid input.
 */
function factorise(n) {
  const factors = [];
  if (!Number.isInteger(n) || n < 2) {
    return factors;
  }
  let rest = n;
  for (let p = 2; p * p <= rest; p += p === 2 ? 1 : 2) {
    let exponent = 0;
    while (rest % p === 0) {
      rest /= p;
      exponent += 1;
    }
    if (exponent > 0) {
      factors.push([p, exponent]);
    }
  }
  if (rest > 1) {
    factors.push([rest, 1]);
  }
  return factors;
}

/**
 * All positive divisors.
 * @param {number} n - positive integer.
 * @returns {number[]} divisors in increasing order.
 */
function divisors(n) {
  const low = [];
  const high = [];
  for (let d = 1; d * d <= n; d += 1) {
    if (n % d === 0) {
      low.push(d);
      if (d * d !== n) {
        high.unshift(n / d);
      }
    }
  }
  return low.concat(high);
}

/**
 * @param {number} n - positive integer.
 * @returns {number} the index k (1-based) with n the k-th prime, or 0 if n is not prime.
 */
function primeIndex(n) {
  if (!isPrime(n)) {
    return 0;
  }
  let count = 0;
  for (let k = 2; k <= n; k += 1) {
    if (isPrime(k)) {
      count += 1;
    }
  }
  return count;
}

/**
 * @param {number} n - positive integer.
 * @returns {number} k with k! = n (smallest k >= 1), or 0 if n is not a factorial.
 */
function factorialIndex(n) {
  let value = 1;
  for (let k = 1; value <= n; k += 1) {
    value *= k;
    if (value === n) {
      return k;
    }
  }
  return 0;
}

/**
 * @param {number} n - positive integer.
 * @returns {number} k with F(k) = n (F(1) = F(2) = 1; the largest such k), or 0 if n is not a Fibonacci number.
 */
function fibonacciIndex(n) {
  let previous = 0;
  let current = 1;
  let k = 1;
  while (current < n) {
    const next = previous + current;
    previous = current;
    current = next;
    k += 1;
  }
  if (current !== n) {
    return 0;
  }
  return n === 1 ? 2 : k;
}

/**
 * @param {number} n - positive integer.
 * @returns {number} k with T(k) = k(k+1)/2 = n, or 0 if n is not triangular.
 */
function triangularIndex(n) {
  const k = Math.round((Math.sqrt(8 * n + 1) - 1) / 2);
  return (k * (k + 1)) / 2 === n ? k : 0;
}

/**
 * @param {number} n - positive integer.
 * @param {number} power - exponent (2 for squares, 3 for cubes).
 * @returns {number} the integer root r with r^power = n, or 0 if there is none.
 */
function integerRoot(n, power) {
  const r = Math.round(Math.pow(n, 1 / power));
  return Math.pow(r, power) === n ? r : 0;
}

/**
 * All properties of n used by kicker, hook and facts.
 * @param {number} n - positive integer.
 * @returns {object} property flags and values.
 */
function properties(n) {
  const divisorList = divisors(n);
  const sigma = divisorList.reduce((sum, d) => sum + d, 0);
  const prime = isPrime(n);
  const powerOfTwoExponent = n > 0 && (n & (n - 1)) === 0 ? Math.round(Math.log2(n)) : -1;
  return {
    divisors: divisorList,
    sigma: sigma,
    classification: sigma - n > n ? 'abundant' : sigma - n === n ? 'perfect' : 'deficient',
    perfect: sigma - n === n,
    factorialIndex: factorialIndex(n),
    factorial: factorialIndex(n) > 0,
    fibonacciIndex: fibonacciIndex(n),
    fibonacci: fibonacciIndex(n) > 0,
    powerOfTwoExponent: powerOfTwoExponent,
    powerOfTwo: powerOfTwoExponent >= 0,
    squareRoot: integerRoot(n, 2),
    square: integerRoot(n, 2) > 0,
    cubeRoot: integerRoot(n, 3),
    cube: integerRoot(n, 3) > 0,
    triangularIndex: triangularIndex(n),
    triangular: triangularIndex(n) > 0,
    prime: prime,
    primeIndex: primeIndex(n),
    twinPartner: prime ? (isPrime(n - 2) ? n - 2 : isPrime(n + 2) ? n + 2 : 0) : 0,
    twinPrime: prime && (isPrime(n - 2) || isPrime(n + 2)),
    sophieGermain: prime && isPrime(2 * n + 1),
    palindrome: String(n) === String(n).split('').reverse().join(''),
  };
}

/**
 * The first property of the fixed priority list that n has.
 * @param {object} props - from properties().
 * @returns {string|null} property key or null.
 */
function topProperty(props) {
  for (const key of CONFIG.priority) {
    if (props[key]) {
      return key;
    }
  }
  return null;
}

/**
 * Kicker: the rarest property of n in the spec's priority list.
 * @param {number} n - positive integer.
 * @returns {string} e.g. "Prime", "Perfect number"; "Abundant number" or "Deficient number" if no listed property holds.
 */
function kicker(n) {
  const props = properties(n);
  const key = topProperty(props);
  if (key !== null) {
    return CONFIG.kickers[key];
  }
  return props.classification === 'abundant' ? CONFIG.kickers.abundant : CONFIG.kickers.deficient;
}

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

/**
 * TeX of n: the number itself for 1 and primes, else its prime factorisation.
 * @param {number} n - positive integer.
 * @returns {string} e.g. "227" or "2^{3} \\cdot 3^{2}".
 */
function symbolTex(n) {
  const factors = factorise(n);
  if (factors.length === 0 || (factors.length === 1 && factors[0][1] === 1)) {
    return String(n);
  }
  return factors.map(([p, e]) => (e === 1 ? String(p) : p + '^{' + e + '}')).join(' \\cdot ');
}

/**
 * The single most remarkable property as one sentence.
 * @param {number} n - positive integer.
 * @param {object} props - from properties().
 * @returns {string} hook sentence.
 */
function hookOf(n, props) {
  const key = topProperty(props);
  const x = ' ' + CONFIG.times + ' ';
  if (key === 'perfect') {
    return n + ' is the sum of its proper divisors: ' + props.divisors.slice(0, -1).join(' + ') + '.';
  }
  if (key === 'factorial') {
    const k = props.factorialIndex;
    const terms = [];
    for (let j = 1; j <= k; j += 1) {
      terms.push(j);
    }
    return n + ' is ' + k + ' factorial: ' + (k === 1 ? '1! = 1' : terms.join(x) + ' = ' + n) + '.';
  }
  if (key === 'fibonacci') {
    return n + ' is the ' + ordinal(props.fibonacciIndex) + ' Fibonacci number, the sum of the two before it.';
  }
  if (key === 'powerOfTwo') {
    return n + ' is 2 to the ' + ordinal(props.powerOfTwoExponent) + ' power: ' + props.powerOfTwoExponent + ' factors of 2.';
  }
  if (key === 'square') {
    return n + ' is a perfect square: ' + props.squareRoot + x + props.squareRoot + '.';
  }
  if (key === 'triangular') {
    return n + ' is the ' + ordinal(props.triangularIndex) + ' triangular number: 1 + 2 + ... + ' + props.triangularIndex + '.';
  }
  if (key === 'twinPrime') {
    const low = Math.min(n, props.twinPartner);
    return low + ' and ' + (low + 2) + ' are twin primes: both prime and only 2 apart.';
  }
  if (key === 'prime') {
    return n + ' is the ' + ordinal(props.primeIndex) + ' prime.';
  }
  if (key === 'palindrome') {
    return n + ' reads the same forwards and backwards.';
  }
  return n + ' has ' + props.divisors.length + ' divisors, which add up to ' + props.sigma + '.';
}

/**
 * Two or three short facts: the number-theory line, other notable properties, binary and Roman numerals.
 * @param {number} n - positive integer.
 * @param {object} props - from properties().
 * @returns {Array<{label: string, value: string}>} facts.
 */
function factsOf(n, props) {
  const facts = [];
  if (props.prime) {
    const parts = [ordinal(props.primeIndex) + ' prime', n === 2 ? 'even' : (n % 4 === 1 ? '4k + 1' : '4k + 3')];
    if (props.sophieGermain) {
      parts.push('Sophie Germain');
    }
    facts.push({ label: 'Prime', value: parts.join(', ') });
  } else {
    facts.push({ label: 'Divisors', value: props.divisors.length + ', sum ' + props.sigma + ' (' + props.classification + ')' });
  }
  const top = topProperty(props);
  const also = Object.keys(CONFIG.alsoNames).filter((key) => key !== top && props[key] && key !== 'perfect');
  if (also.length > 0) {
    facts.push({ label: 'Also', value: also.map((key) => CONFIG.alsoNames[key]).join(', ') });
  }
  facts.push({ label: 'Binary', value: n.toString(2) });
  facts.push({ label: 'Roman', value: romanNumeral(n) });
  return facts.slice(0, CONFIG.maxFacts);
}

/**
 * English name of a whole number, British style ("and" after hundred), first letter capital.
 * @param {number} n - integer 0..999999.
 * @returns {string} e.g. "Two hundred and twenty-seven".
 */
function numberName(n) {
  const words = numberWords(n);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Lower-case English words of a whole number.
 * @param {number} n - integer 0..999999.
 * @returns {string} e.g. "three hundred and sixty-six".
 */
function numberWords(n) {
  const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
    'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  if (!Number.isInteger(n) || n < 0) {
    return '';
  }
  if (n < 20) {
    return ones[n];
  }
  if (n < 100) {
    return tens[Math.floor(n / 10)] + (n % 10 === 0 ? '' : '-' + ones[n % 10]);
  }
  if (n < 1000) {
    const rest = n % 100;
    return ones[Math.floor(n / 100)] + ' hundred' + (rest === 0 ? '' : ' and ' + numberWords(rest));
  }
  if (n < 1000000) {
    const rest = n % 1000;
    const joiner = rest === 0 ? '' : rest < 100 ? ' and ' : ' ';
    return numberWords(Math.floor(n / 1000)) + ' thousand' + (rest === 0 ? '' : joiner + numberWords(rest));
  }
  return String(n);
}

/**
 * Roman numeral.
 * @param {number} n - integer 1..3999.
 * @returns {string} e.g. "CCXXVII"; "" outside the range.
 */
function romanNumeral(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) {
    return '';
  }
  const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let rest = n;
  let text = '';
  for (const [value, symbol] of table) {
    while (rest >= value) {
      text += symbol;
      rest -= value;
    }
  }
  return text;
}

/**
 * English ordinal.
 * @param {number} k - non-negative integer.
 * @returns {string} e.g. "1st", "12th", "49th", "103rd".
 */
function ordinal(k) {
  const lastTwo = k % 100;
  const last = k % 10;
  if (lastTwo >= 11 && lastTwo <= 13) {
    return k + 'th';
  }
  return k + (last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th');
}

// ---------------------------------------------------------------------------------------------
// Ulam spiral
// ---------------------------------------------------------------------------------------------

/**
 * Primes in a square Ulam spiral that contains n.
 * 1 sits in the centre cell; 2 is to its right, then the spiral turns counter-clockwise on screen
 * (3 above 2, 4 above 1, 5 left of 4, ...). Coordinates are cell indices with x to the right and y downwards.
 * @param {number} n - positive integer.
 * @returns {{size: number, cells: Array<[number, number]>, mark: [number, number]}} size = smallest odd number with
 *   size^2 >= n, clamped to 15..21; cells = positions of all primes 2..size^2; mark = position of n.
 */
function ulamSpiral(n) {
  let size = Math.ceil(Math.sqrt(Math.max(n, 1)));
  if (size % 2 === 0) {
    size += 1;
  }
  size = Math.min(Math.max(size, CONFIG.spiralMinSize), CONFIG.spiralMaxSize);
  const centre = (size - 1) / 2;
  const last = size * size;
  const cells = [];
  let mark = [centre, centre];
  // Directions on screen: right, up, left, down; run lengths 1, 1, 2, 2, 3, 3, ...
  const steps = [[1, 0], [0, -1], [-1, 0], [0, 1]];
  let x = centre;
  let y = centre;
  let direction = 0;
  let runLength = 1;
  let stepsInRun = 0;
  let turnsAtThisLength = 0;
  for (let value = 1; value <= last; value += 1) {
    if (value === n) {
      mark = [x, y];
    }
    if (isPrime(value)) {
      cells.push([x, y]);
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
  return { size: size, cells: cells, mark: mark };
}

// ---------------------------------------------------------------------------------------------
// Time zone and date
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
 * Day of the year of an instant in a time zone.
 * @param {Date} now - the instant.
 * @param {string} [zone] - IANA zone name (invalid or missing: the default zone).
 * @returns {number} 1..366 (1 = 1 January).
 */
function dayOfYear(now, zone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: resolveZone(zone), year: 'numeric', month: 'numeric', day: 'numeric',
  });
  const parts = {};
  for (const part of formatter.formatToParts(now)) {
    parts[part.type] = Number(part.value);
  }
  const millisecondsPerDay = 86400000;
  const day = (Date.UTC(parts.year, parts.month - 1, parts.day) - Date.UTC(parts.year, 0, 1)) / millisecondsPerDay + 1;
  return Math.min(Math.max(Math.round(day), CONFIG.minDay), CONFIG.maxDay);
}

// ---------------------------------------------------------------------------------------------
// Small utilities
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
 * Cut text to a maximum length, ending in an ellipsis if cut.
 * @param {string} text - any text.
 * @param {number} limit - maximum characters, the ellipsis included.
 * @returns {string} text of at most `limit` characters.
 */
function shorten(text, limit) {
  if (text.length <= limit) {
    return text;
  }
  return text.slice(0, limit - 1).trimEnd() + CONFIG.ellipsis;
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
// run(input), so the file must not be an ES module (L-05). Node's ESM import still sees these names (tests).
if (typeof module !== 'undefined') {
  module.exports = { run, transform, factorise, isPrime, kicker, ulamSpiral, numberName, dayOfYear };
}
