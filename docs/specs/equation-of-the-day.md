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
   - Writes `data/days/001..366.json`, cycling the list in a seeded shuffle that keeps the fields mixed, plus
     `data/index.json`.
   - Wikidata is CC0. The Wikipedia extract is CC BY-SA; credit "Wikidata (CC0) · Wikipedia (CC BY-SA)".
3. **Polling URL:**
   `https://cdn.jsdelivr.net/gh/hbarquanta/trmnl-plugins@main/plugins/equation-of-the-day/data/days/{{ "now" | date: "%j" }}.json`.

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
```js
{ ok, name, field, year, who, tex, symbols: [[tex, meaning]], hook, story, plot: { lines: [[[x, y], ...]],
  xlabel, ylabel } | null, credit }
```
- At most 120 points per line and at most 4 lines.
- The story is the first two sentences of the extract, at most 260 characters (same sentence rule as Molecule).
- Never throws. On bad input it returns `{ ok: false, message: "No equation today" }`.

## Markup
- **Full:** the equation large in KaTeX at the top centre (the hero), with the name and the "who, year" kicker. Below
  on the left is the plot (SVG); on the right are the symbols (2-5 rows of KaTeX symbol and meaning), the hook, the
  story and the credit. Long equations shrink with a fit step (as in Phase-Portrait).
- **Half sizes:** equation and name. **Quadrant:** the equation only, fitted.
- House font, framework classes, lessons L-10 and L-11.

## Tests (spec-only, separate agent)
- Every plot kind gives finite points inside the box.
- Lines and points stay within their limits.
- Story cut, size budget and bad input.
- The build check fails when `tex` does not parse and when the sitelink differs (fixtures).
- Shuffle: no field twice in a row.
