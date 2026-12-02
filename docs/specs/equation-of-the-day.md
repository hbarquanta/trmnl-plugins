# Spec: Equation of the Day (`plugins/equation-of-the-day/`)

Physics (and the rest of the mathematical sciences) part of the science series (D-05). One important equation per day,
typeset in KaTeX, with a small plot that shows what it does, what each symbol means, and a short sourced story. Same
layout grammar as Molecule and Number of the Day: plate, kicker, name, symbol, hook, story, facts, credit.

## Data pipeline
1. **Curated list** `data/equations.json`, about 150 entries:
   `{ qid, name, field, year, who, tex, symbols: [[tex, meaning]], hook, plot, wiki }`.
   - `qid`: Wikidata item; `wiki`: English Wikipedia title.
   - `field`: one of classical mechanics, electromagnetism, thermodynamics & statistical mechanics, quantum mechanics,
     relativity & cosmology, waves & optics, fluids, chemistry, mathematics, probability & information, biology &
     dynamics.
   - `tex`: the display equation. Start from Wikidata P2534 (defining formula) where it exists. A curator may rewrite it
     into the common textbook form, and then sets `tex_source: "curated"`.
   - `who` and `year` are `null` when the Wikipedia article does not settle them; `tex_source` is `"wikidata"`
     (P2534 verbatim) or `"curated"`.
   - `symbols`: 2-5 pairs, each meaning at most 40 characters, in our own words.
   - `hook`: at most 90 characters, our own words, checked against the Wikipedia article.
   - `plot`: a hint from a fixed set (below), or `null`.
   - Selection: the widely taught, field-defining equations, spread over the fields, from Newton's second law to
     Schroedinger, Maxwell, Boltzmann's entropy, Navier-Stokes, Arrhenius, Nernst, Bayes, Shannon entropy, Euler's
     identity, logistic map, Lotka-Volterra, Michaelis-Menten. No obscure ones.
2. **Build script** `scripts/build-equations.mjs` (by hand, never at render time).
   - For each entry it fetches Wikidata `wbgetentities` (P2534, label, sitelink) and the Wikipedia summary extract.
   - Checks: the QID resolves; the sitelink matches `wiki`; the page is not a disambiguation page; `tex` parses with
     KaTeX (`katex.renderToString`, `throwOnError: true`; katex from npx or a project-local dev dependency); hook and
     meanings stay within their lengths.
   - Writes `data/days/MM-DD.json` for the 366 calendar dates (02-29 included), cycling the list in a seeded shuffle
     that keeps the fields mixed, plus `data/index.json`. Cycle day N goes to the date that is day N of the leap year
     2028 (`monthDayOfLeapDay`), so every date keeps the equation its day-of-year file `NNN.json` had before
     2026-12-02 (in a leap year). Each file carries its date as the first field `date` (`"MM-DD"`). Nothing is
     written if any check fails.
   - Wikidata is CC0. The Wikipedia extract is CC BY-SA; credit "Wikidata (CC0) · Wikipedia (CC BY-SA)".
3. **Polling and day choice** (changed 2026-12-02, same scheme as Number of the Day v2; before, one URL keyed by the
   UTC day of the year `%j`, so installers far from UTC saw the day change at the wrong local time, store panel).
   Two URLs, today's and tomorrow's UTC date as MM-DD, served by jsDelivr from the public repo:
   - `.../plugins/equation-of-the-day/data/days/{{ "now" | date: "%m-%d" }}.json` (IDX_0)
   - `.../plugins/equation-of-the-day/data/days/{{ "now" | date: "%s" | plus: 86400 | date: "%m-%d" }}.json` (IDX_1)
   (base `https://cdn.jsdelivr.net/gh/hbarquanta/trmnl-plugins@main`; the `date` filter reads the integer from `plus`
   as a Unix timestamp, see `number-of-the-day.md`). The transform shows the file whose `date` equals the local date
   (`trmnl.user.time_zone_iana`, fallback Europe/Vienna); if neither does, the one closest to it (days on a leap-year
   circle, a tie goes to IDX_0); a missing file or one without `name` and `tex` is skipped, so one file alone is
   shown whatever its date. A file without a valid `date` counts as farther than any dated one.

## Plot hints
Each hint is computed into an SVG polyline in the transform, in a 0..1000 x 0..600 box:
- `{ kind: "function", expr: <id>, x: [a, b] }`: one curve from a fixed table of named functions. Examples:
  `exp_decay`, `gaussian`, `sine`, `damped_oscillator`, `blackbody` (Planck at 3 temperatures), `maxwell_boltzmann`,
  `arrhenius`, `logistic`, `inverse_square`, `michaelis_menten`, `lorentz_gamma`, `harmonic_well`, `particle_in_box`
  (first 3 states).
- `{ kind: "phase", system: "lotka_volterra" | "pendulum" | "van_der_pol" }`: a few trajectories, integrated with
  fixed-step RK4.
- `{ kind: "map", system: "logistic_bifurcation" }`: a coarse bifurcation diagram.
- `null`: no plot. The symbol table takes the plate.

Each curve carries axis labels, as short text, from the same table.

## Transform output (at most 4500 bytes)
Input: `{ IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }`; each IDX is a day file, `{ data: "<json text>" }` or
missing. For backward compatibility an input without IDX_0 and IDX_1 is read as the single day file (parsed object,
or `{ data: "<json text>" | object }`), the only candidate. Day choice as in "Polling and day choice" above
(`pickDay`, exported with `localMonthDay`).
```js
{ ok, name, field, year, who, tex, symbols: [[tex, meaning]], hook, story, plot: { lines: [[[x, y], ...]],
  xlabel, ylabel } | null, credit }
```
- At most 120 points per line and at most 4 lines.
- The story is the first two sentences of the extract, at most 260 characters (same sentence rule as Molecule).
- Never throws. On bad input it returns `{ ok: false, message: "No equation today" }`.

## Markup
Science series Template B "Band" (panel 3 of `plan/reviews/2026-12-01_community-batch/`, D-07); the shared parts
(house font, KaTeX loader and fit, icon, title bar, empty state, credit, type scale) come from
`snippets/series-core.liquid` through `scripts/sync-series.mjs`.
- **Full:** the equation large in KaTeX in a band across the top (the hero, fitted), the name centred under it, a
  divider, then 7 | 5 columns. With a plot: the framed plot left (axis captions above and below); right the field as
  kicker, the hook, the story (X only), a divider, fact rows ("By | who, year", then the symbols: 2 on the OG, 3 on
  the X) and the credit. Without a plot: the symbol table fills the left cell at the larger size (4 on the OG, 5 on
  the X); right the kicker, hook, story, the "By" row and the credit.
- **Half horizontal:** band (58cqh), name and kicker under it. **Half vertical:** band (50cqh), divider, name and
  kicker centred. **Quadrant:** the equation only, fitted.
- House font, framework classes, lessons L-10 and L-11.

## Tests (spec-only, separate agent)
- Every plot kind gives finite points inside the box.
- Lines and points stay within their limits.
- Story cut, size budget and bad input.
- The build check fails when `tex` does not parse and when the sitelink differs (fixtures).
- Shuffle: no field twice in a row.
- Day choice (2026-12-02): the file whose date is the local date is shown, across zones (east and west of UTC, around
  UTC midnight); closest date otherwise, tie to IDX_0; a missing or invalid file is skipped; the single-file and
  `{ data }` inputs still work. The build writes 366 files named `MM-DD.json` whose `date` field equals the name, and
  cycle day N lands on day N of 2028.
