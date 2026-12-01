# Spec: Number of the Day (`plugins/number-of-the-day/`)

Maths part of the science series (D-05). Today's number with what makes it special, an Ulam prime spiral as
the plate, and on prime days Chebyshev's prime race. Same layout grammar as Molecule of the Day: plate, kicker,
name, symbol, hook, story, facts, credit.

## Which number
`n` = day of the year in `trmnl.user.time_zone_iana` (fallback Europe/Vienna), 1..366. Small numbers are the
richest in properties and OEIS appearances; the year repeats the cycle, which is accepted.

## Data
- **Computed in the transform** (no network): prime or not; prime factorisation; number of divisors and their sum;
  perfect / abundant / deficient; square, cube, triangular, Fibonacci, factorial, power of two; palindrome; binary
  and Roman numerals; for primes: index (n is the k-th prime), twin prime, Sophie Germain prime, residue mod 4.
- **Snapshot** `data/oeis/<NNN>.json`, built by `scripts/build-number-oeis.mjs` (polite, 1 request/s, descriptive
  User-Agent): from `https://oeis.org/search?q=<n>&fmt=json` keep the total count of sequences containing n and the
  three best-known sequences (A-number, name, max 80 chars). OEIS content is CC BY-SA 4.0: credit line
  "OEIS (CC BY-SA 4.0)". At most 2 kB per file.
- **Snapshot** `data/prime-race.json` (built once): the lead of 4k+3 over 4k+1 primes, sampled at 200 points up to
  10,000,000, plus the first x where 4k+1 leads (26,861) and the number of primes below 10^7 where 4k+1 leads
  (both computed by the build script, not quoted from memory).
- **Polling:** two URLs, `.../data/oeis/{{ "now" | date: "%j" }}.json` and `.../data/prime-race.json` (jsDelivr).
  The polled date is UTC (L-09); the transform computes n from the local zone and uses the OEIS file only if its
  `n` matches, else shows the computed facts without OEIS.

## Transform output (at most 4500 bytes)
```js
{ ok, n, name /* e.g. "Two hundred and twenty-seven" */, kicker /* "Prime" | "Perfect number" | ... */,
  symbol_tex /* e.g. "227", or "2^{3} \\cdot 3^{2}" */, hook /* the single most remarkable property */,
  facts: [{ label, value }] /* 2-3 */, oeis: { count, top: [{ a, name }] } | null,
  spiral: { size, cells: [[x, y]], mark: [x, y] } /* primes in a size x size Ulam spiral containing n */,
  race: { points: [[x, y]], first_lead, lead_count } | null /* only when n is prime */,
  credit }
```
Rules: the hook picks the rarest property in a fixed priority list (perfect > factorial > Fibonacci > power of
two > square > triangular > twin prime > prime > palindrome > otherwise "has d divisors"). The spiral size is the
smallest odd number whose square is at least n, min 15, max 21; coordinates are 0..size-1. Never throws.

## Markup
Full: the Ulam spiral (SVG, primes as dots, n as a ring) as the plate; on prime days a small race curve under it;
right side: kicker, the number large, symbol (KaTeX), hook, facts, OEIS line, credit. Smaller sizes: number +
spiral; quadrant: number + kicker.

## Tests (spec-only, separate agent)
Factorisation and primality for known n (1, 2, 6, 28, 97, 227, 256, 360); kicker priority; spiral contains n and only
primes; race present only on prime days; OEIS file ignored when its n differs; zone fallback; size budget; never throws.

## Decisions taken during the build (2026-11-30)
- **OEIS format:** `fmt=json` carries no total count, so the build reads `fmt=text` ("Showing 1-10 of N" + names).
  For common numbers OEIS answers "Too many results": `count: null`, and the top three come from
  `q=<n> keyword:core`. Otherwise the top three are OEIS's own first three results. The markup handles `count: null`.
- **Kicker fallback:** "Abundant number" or "Deficient number" when no listed property holds.
- **Facts (max 3):** "Prime" (index, 4k+1/4k+3, Sophie Germain) or "Divisors" (count, sum, class); "Also" (other
  properties); then "Binary", "Roman".
- **Credit:** "OEIS (CC BY-SA 4.0)" when OEIS data is shown, else empty.
- **Name and symbol:** British "and" ("Two hundred and twenty-seven"); `symbol_tex` is the number for 1 and primes,
  else the factorisation with `\cdot`.
- **Spiral:** 1 in the centre, 2 to its right, then counter-clockwise; y grows downwards.
- **Race:** 200 points every 50,000 up to 10^7 (the short first lead at 26,861 is below the sampling; it is given as
  `first_lead`). Computed by `scripts/build-prime-race.mjs`: first_lead 26861, lead_count 239 (checked with an
  independent sieve).
- **Budget:** OEIS names are clamped to 80 characters, so the 4500-byte budget is a backstop (largest output in a
  366-day sweep with oversized OEIS files: 4026 bytes); trimming order: halve race points (to 25), drop OEIS names,
  drop the race.
- **Midnight:** the OEIS file is polled by UTC date; for an hour or two after local midnight its `n` does not match
  and no OEIS line is shown.
