# Spec: Number of the Day (`plugins/number-of-the-day/`), version 2

One remarkable number per calendar day, with what makes it special, in plain science English. Part of the science
series (D-05, D-07). It replaces version 1 (day-of-year as the number, `number-of-the-day-v1.md`; user 2026-12-01:
"one cool number for each day … not just the consecutive").

## The list `data/numbers.json` (curated, 366 entries, one per calendar day MM-DD including 02-29)
Each entry is `{ date: "MM-DD", value_tex, value_plain, name, kind, hook, facts: [[label, value]], story, sources:
[url], plot, digits?, cf? }`.
- `kind` is one of: integer, prime, math constant, physical constant, ratio, record, curiosity.
- `value_tex` is the number as shown, in KaTeX. It can be 1729, `\pi = 3.14159\,26535\ldots`,
  `6.022\,140\,76 \times 10^{23}`, `\tfrac{1+\sqrt5}{2}` or `2^{136\,279\,841}-1`.
- `hook`: at most 90 characters, the single most surprising fact, in our own words.
- `value_plain`: the number in plain text (the fallback until KaTeX renders). For `ulam` and `factor_tree` it must be
  a plain integer ("1729"; spaces and commas are ignored).
- `facts`: 2 or 3 short label/value pairs, for example "Digits known", "First appears", "Discovered"; a label has at
  most 24 characters, a value at most 40 (decided 2026-12-02, so a fact row fits one line on the OG).
- `story`: at most 260 characters, our own words, built on the cited sources.
- `sources`: at least one citable URL (Wikipedia, OEIS, NIST CODATA for physical constants, MathWorld). Every number
  and claim in the hook, facts and story must be in a source.
- `plot`: optional hint from a fixed set:
  - `ulam`: an Ulam spiral with the number marked (integers up to 10^4);
  - `digits`: a digit histogram, for irrational constants; the digits come from the entry's `digits` field;
  - `continued_fraction`: a continued-fraction ladder from the entry's `cf` field;
  - `factor_tree`;
  - `none` (also when `plot` is missing).
- `digits` (needed by `digits`): the decimal places only (after the point, no sign, point or spaces), at most 400
  characters 0-9, from a cited source (OEIS b-file or the like); at least 10.
- `cf` (needed by `continued_fraction`, added 2026-12-02): the leading terms `[a0, a1, a2, ...]` of the number's
  continued fraction as given by a cited source (OEIS), 2 to 60 safe integers, `a1...` >= 1. They are taken as the
  start of an infinite expansion (irrational numbers only). Nothing is computed beyond these terms, and never from
  a decimal approximation.
- **Date fit:** numbers with a natural date get it: pi on 03-14, e on 02-07 (2.7), tau on 06-28 and Avogadro's
  number on 10-23 (Mole Day). The rest are spread so that kinds alternate and neighbouring days never share a kind.
- **Balance:** about one third integers with a story (1729, 6174, 8128, 196, 42 …), one third mathematical
  constants (pi, e, phi, Euler-Mascheroni gamma, Feigenbaum delta, Apery's constant …), and one third physical
  constants and measured ratios (fine-structure constant, proton/electron mass ratio, c, h, k_B …), plus records
  (the largest known prime). Each appears once a year.
- **Values:** physical constants use CODATA 2022 (cite the NIST page); exact SI constants are marked exact.

## Build `scripts/build-numbers.mjs`
`node scripts/build-numbers.mjs [--list FILE] [--out DIR] [--allow-partial]`; exports `validateEntry`, `validateList`,
`buildDay`.
- Validate the list: 366 entries with 366 unique valid dates, 02-29 included (`--allow-partial` drops only this
  coverage check, for fixtures and drafts); per entry the kind, the lengths above, 2-3 facts, at least one http(s)
  source, `value_tex` parses with the project-local KaTeX 0.19.1 in display mode (same check as Equation), the plot
  hint is one of the set and computes with the plugin's own transform (`ulam` needs an integer 1..10^4, `factor_tree`
  2..10^12, `digits` a `digits` string, `continued_fraction` a valid `cf`), and the transform shows the entry with its
  plot within the 4500-byte budget. Neighbouring days with the same kind are warnings, not errors.
- Write `data/days/MM-DD.json` (the entry's fields in a fixed order; `plot` defaults to "none"). Nothing is written
  if any check fails.
- Polling: two URLs, today's and tomorrow's UTC date as MM-DD. The transform uses the file whose date matches the
  local date, so installers far from UTC get the right day (panel 2026-12-01):
  - `.../data/days/{{ "now" | date: "%m-%d" }}.json` (IDX_0)
  - `.../data/days/{{ "now" | date: "%s" | plus: 86400 | date: "%m-%d" }}.json` (IDX_1). The `date` filter takes the
    integer that `plus` returns as a Unix timestamp: Liquid 5 `Utils.to_date` maps an Integer (or a string of digits)
    to `Time.at` (checked in the liquid 5.14.0 gem source, `lib/liquid/utils.rb`, 2026-12-02); This Day in History
    uses the same expression live.

## Transform output (at most 4500 bytes)
Input: `{ IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }`; each IDX is a day file, `{ data: "<json text>" }` or
missing; the zone falls back to Europe/Vienna.
- **Day choice** (`pickDay`): the file whose date equals the local date; if neither does, the one closest to it
  (days on a leap-year circle, a tie goes to IDX_0); a missing or invalid file is skipped, so one file alone is
  shown whatever its date (decided 2026-12-02: a slightly wrong day beats an empty screen). Note: west of UTC, after
  UTC midnight both polled files are ahead of the local date, so the closest one is tomorrow's number.
`{ ok, date_label, value_tex, value_plain, name, kind, hook, facts, story, plot: {...} | null, credit }`
(`value_plain` added 2026-12-02 as the markup's fallback text; `date_label` is the chosen file's date, "14 March").
- The plot is computed in the transform (exported pure helpers `ulamCells`, `digitCounts`, `factorTree`):
  - `ulam`: the prime cells of an odd square spiral containing the number (side = smallest odd number with side^2 >=
    n, at least 21; n <= 10^4, else null); `{ type, side, rows, mark: [x, y], caption }`, `rows` one base-32 string
    per row (`0-9a-v`, 5 cells per character, leftmost cell = 16), one SVG unit per cell;
  - `digits`: counts 0-9 from the entry's digit string and its length; `{ type, length, base, bars: [[x, top,
    height, count, digit]], mean_y, caption }` in a 1000 x 800 box;
  - `continued_fraction`: the first 7 of the entry's terms as a ladder, plus the convergents with denominators up
    to 10^9 (first 5 in the caption); `{ type, terms, font, rows, bars, ones, dots, convergents, caption }` in a
    1000 x 1000 box;
  - `factor_tree`: the prime factorisation (integers 2..10^12) as a tree: each inner node splits into its divisor
    nearest below the square root and the cofactor, a prime power is a circled leaf (the root p^k splits into p and
    p^(k-1); a prime is a single leaf); `{ type, font, nodes: [[x, y, base, exp, r]], edges, tex, caption }` in a
    1000 x 800 box.
  When the output is too large the story is shortened (down to 100 characters), then the plot dropped.
- Credit: the source names in first-seen order, joined by a middle dot (en.wikipedia.org -> Wikipedia, oeis.org ->
  OEIS, physics.nist.gov -> NIST CODATA, mathworld.wolfram.com -> MathWorld, else the host), plus "(CC BY-SA)" when
  Wikipedia or OEIS is among them, for example "OEIS · Wikipedia (CC BY-SA)".
- Never throws. On bad input it returns `{ ok: false, message: "No number today" }`.

## Markup
Series design system (Template A "Plate"): the plot as the plate on the left (inline SVG, black on white, one-line
caption under it); on the right the kicker (kind), the number as the hero (KaTeX, fitted), its name, the hook, the
story, the facts and the credit. Without a plot the plate is the number itself, large and fitted, and the right
column drops the hero. Small sizes: number and name (half sizes also the kicker and the plot when there is one;
the quadrant only number and name).

## Tests (spec-only agent)
- The list: 366 dates, unique, lengths and sources present.
- The date choice by local date from the two polled files, across zones.
- Every plot kind's output is in range.
- Bad input, size budget, never throws.
