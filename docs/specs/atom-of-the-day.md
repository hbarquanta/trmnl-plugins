# Spec: Atom of the Day (`plugins/atom-of-the-day/`)

Chemistry part of the science series (D-05), next to Molecule, Number and Equation of the Day. One element per day.
Most days it comes from a rotating pool. On an anniversary day it is the element whose discovery (or isolation,
announcement, naming) happened on that calendar date. Same layout grammar as the siblings: plate, kicker, name,
symbol, hook, story, facts, credit. On anniversary days an extra line reads "On this day in 1774 ...".

Status: draft from a research panel. Dates marked medium or low in the table below still need a check against the
primary source before they go into `data/anniversaries.json`. All sources were read on 2026-12-01.

## 1. Data sources and licences

| Source | Fields we would use | Licence / terms | Verdict |
|---|---|---|---|
| PubChem periodic table `https://pubchem.ncbi.nlm.nih.gov/rest/pug/periodictable/JSON` (118 rows, checked) | AtomicNumber, Symbol, Name, AtomicWeight, CPKHexColor, ElectronConfiguration, Electronegativity (Pauling), AtomicRadius (pm), IonizationEnergy (eV), ElectronAffinity (eV), OxidationStates, StandardState, MeltingPoint (K), BoilingPoint (K), Density (g/cm3), GroupBlock, YearDiscovered | NCBI policy (https://www.ncbi.nlm.nih.gov/home/about/policies/): US-government material is public domain, and for molecular databases "NCBI itself places no restrictions on the use or distribution of the data". Third-party data may carry rights, but NCBI does not accept submissions that restrict reuse. | **Primary source for numbers.** Credit "PubChem". Quirks: subshells in Madelung order (`[Ar]4s2 3d6`); superheavies marked `(predicted)`; `YearDiscovered` is "Ancient" for some. |
| Wikidata (CC0) | P61 discoverer, P575 time of discovery (with precision), P1086 Z, sitelinks | CC0 | **Primary source for discoverer and as a cross-check.** P575 has day precision for only 8 elements (SPARQL query, 2026-12-01): He 1868-08-18, B 1808-06-30, Xe 1898-07-12, Lr 1961-02-14, Db 1970-02-18, Mt 1982-08-29, Ds 1994-11-09, Rg 1994-12-08. |
| Wikipedia summary / article (CC BY-SA) | story (first two sentences), date candidates | CC BY-SA 4.0 | **Story**, same as the siblings. |
| Bowserinator/Periodic-Table-JSON (GitHub, `LICENSE.md`) | `shells`, `summary`, `discovered_by`, `named_by`, `electron_configuration_semantic` | CC BY-SA 3.0 (its summaries come from Wikipedia) | **Not needed.** Its only extra field is `shells`, which the build computes from the configuration. It has 119 entries (includes Ununennium) and has `discovered_by: "5000 BC"` for Fe. |
| NIST Atomic Spectra Database (ground-state configurations) | configuration check | NIST Standard Reference Data (SRD 78): copyrighted, reproduction needs permission (nist.gov/srd/public-law) | **Not used** (amended 2026-12-02, section 7). |

Abundance: none of the sources above has it in machine-readable, freely licensed form (CRC tables are copyrighted).
Leave it out unless a CC0 source is found (Wikidata not checked for this; unverified).

## 2. Which element on which day

### 2.1 Keying by calendar date, not day of year
The siblings key their files by `%j`. That does not work here: an anniversary is a calendar date, and `%j` moves by
one day after 28 Feb in leap years. Files are `data/days/MM-DD.json` (366 files, including `02-29`). The polling URL is
`.../data/days/{{ "now" | date: "%m-%d" }}.json`. The polled date is UTC (L-09). The transform computes the local
date and shows the anniversary line only if the file's `mmdd` matches it. In the 1-2 h after local midnight the
line is hidden and the element itself is shown.

### 2.2 Anniversary events: `data/anniversaries.json` (curated)
`[{ z, date: "YYYY-MM-DD" (Gregorian), kind, who, text, source, quote, confidence }]`
- `kind`: `discovered` (first observation, first synthesis, first spectral line), `isolated`, `announced`
  (read or published), `recognised` (IUPAC/JWP), `named`, `culture` (an established "day" such as Mole Day).
- `text`: our own words, at most 90 characters, e.g. "Joseph Priestley freed a new gas by heating mercuric oxide".
- `confidence`: `high` = primary source, or two independent good sources agree; `medium` = one good secondary
  source; `low` = sources conflict or the date is unsourced. **Only high and medium enter the schedule.**
- Several events per element are allowed. Julian (Old Style) dates are converted, and the original goes into
  `quote`.

### 2.3 Assignment rule (deterministic; each day gets one element, each element at most one anniversary)
1. Candidates: all events with confidence of medium or higher. Grouped by calendar day (MM-DD) and by element.
2. Each element's candidates are ranked: scientific events before `culture`, then by **event date, earliest first**
   (the earliest dated moment the element entered science), then by confidence.
3. Elements are processed in order of **fewest candidates first**, then lower Z. Each takes its best-ranked
   candidate whose day is still free. An element with no free candidate goes to the pool like any other.
   Processing the scarcest elements first gives the largest number of elements an anniversary. The tie-break
   (lower Z) is mechanical, and nobody has to judge which element is "more famous".
4. Days not taken become pool days.
5. The build prints the resolved calendar and every loser (element, day lost, winner), so that a curator can see
   the effect of adding or verifying an event.

Collisions the rule resolves with today's candidates:
| Day | Contenders | Winner | Why |
|---|---|---|---|
| 01 Nov (Ivy Mike, 1952) | Es (99), Fm (100) | Es | both have one candidate; lower Z |
| 11 Nov (1945, ACS presentation) | Am (95), Cm (96) | Am | same |
| 19 Nov (Davy's Bakerian lecture, 1807) | Na (11), K (19) | Na | same; K gets 06 Oct if Davy's 6 Oct 1807 isolation is ever verified |
| 21 Jun (Tennant's letter, 1804) | Os (76), Ir (77) | Os | same |
| 30 Dec 2015 (IUPAC recognition) / 28 Nov 2016 (names) | Nh, Mc, Ts, Og | Nh takes 30 Dec | Nh has only these two candidates; Mc, Ts and Og have earlier dated events (02 Feb, 09 Apr, 09 Oct). 28 Nov goes to the pool |
| 30 May | Kr (1898 separated), Fl (2012 named) | Kr | Kr has one candidate; Fl takes 01 Jun 2011 (IUPAC recognised) |
| 09 Feb | Cn (1996 created), Cf ("about" 9 Feb 1950) | Cn | Cf's "about" date is low; Cf takes 17 Mar 1950 (announced) |

With today's list: **38 anniversary days**, 328 pool days.

### 2.4 Pool order
- Target: every element appears **3 times a year**, its anniversary included (118 x 3 = 354). Elements with an
  anniversary get 2 pool copies; the others get 3. That makes 316 pool copies for 328 pool days. The 12 spare days get a 4th
  copy, given to the lowest-Z elements without an anniversary (today: Li, Be, B, Mg, Al, Si, P, S, K, Ca, Sc, Ti),
  the ones most readers meet first.
- Fill the pool days in calendar order, 01-01 to 12-31. At each day pick, among the elements with copies left, the one
  with the **most copies left**. Ties are broken by a seeded rank (mulberry32, seed string `"atom-of-the-day-v1"`,
  fixed in the build script). The pick must satisfy:
  - **gap:** at least 60 days (cyclic over the year, so 31 Dec to 1 Jan counts) since or until any other
    appearance of the same element, its anniversary included;
  - **variety (soft):** not the same `GroupBlock` as the day before (avoids runs of lanthanides).
  If no element fits, the build drops the variety rule, then lowers the gap to 30. If still none fits, the build
  fails (it never silently breaks the spacing).
- Changing the seed or the anniversary list reshuffles the year. The build is reproducible, and `data/index.json`
  records the seed, the counts and the build date.

## 3. Build script `scripts/build-atoms.mjs` (by hand, never at render time)
- Inputs: the PubChem JSON (one request), Wikidata (one SPARQL query: P61, P575, sitelinks), the Wikipedia summary per
  element (1 request/s, descriptive User-Agent; Wikimedia rate-limits fast loops, as seen in this panel),
  `data/elements.json` (curated: `{ z, wiki, hook }`, hook at most 90 characters, our words), and
  `data/anniversaries.json`.
- Configuration: take PubChem's string, strip `(predicted)` into a flag `predicted: true`, and reorder the subshells
  by n, then l (`[Ar] 3d6 4s2`, the IUPAC/NIST style). **Never compute it from Aufbau**, so the anomalies stay
  (Cr `[Ar] 3d5 4s1`, Cu, Nb, Mo, Ru, Rh, Pd, Ag, Pt, Au, La, Ce, Gd, Ac, Th, Pa, U, Np, Cm, Lr).
- Shells: electrons per principal quantum number n, summed from the expanded configuration. Check: sum = Z.
- Checks (the build fails on any of them): 118 elements; Z, symbol and name agree between PubChem and Wikidata; the
  sum of shells is Z; `config_tex` renders with KaTeX (`throwOnError: true`); every anniversary has a source URL and a
  quote; no two anniversaries resolve to the same day; the pool spacing holds; the Wikipedia page exists and is not
  a disambiguation page; every Wikidata day-precision P575 date that disagrees with our curated date is printed as a
  warning (not an error, because Wikidata is unsourced for these).
- Writes `data/days/MM-DD.json` (366 files, each at most 6 kB) and `data/index.json`.

## 4. Day file and transform output
Day file:
```js
{ mmdd, z, symbol, name, mass /* g/mol, PubChem string kept for significant figures */, block, period, group,
  config, predicted, shells: [2, 8, ...], state, melt_k, boil_k, density /* g/cm3 */, en_pauling, ie_ev,
  year_discovered, discoverer, hook, story,
  anniversary: { year, kind, text, who, source } | null,
  source: { pubchem, wikidata, wiki } }
```
Transform output (`src/transform.js`, CommonJS, L-05, at most 4500 bytes, never throws):
```js
{ ok, z, symbol, name, mass, kicker /* "Noble gas · period 2 · group 18" */, config_tex /* "[\\mathrm{Ne}]\\,3s^{2}\\,3p^{6}" */,
  shells, plate: { rings: [[r, n_e]], dots: [[cx, cy]] } /* 0..1000 box */, hook, story,
  facts: [{ label, value }] /* 2-3 */, anniversary_line /* "On this day in 1774 (252 years ago): ..." */ | null,
  credit: "PubChem · Wikidata (CC0) · Wikipedia (CC BY-SA)" }
```
- Facts, in a fixed priority order, first 3 that exist: state at 25 °C with melting point (°C, from K); density;
  electronegativity (Pauling); first ionisation energy (eV); discovered (year, discoverer; "known since antiquity" for
  Ancient). For `predicted` elements: "Configuration predicted", plus discovery year and laboratory.
- Story: first two sentences of the Wikipedia extract, at most 260 characters, same cutting rule as Wien Fakten. If an
  anniversary is shown, at most 180 characters, so the screen stays uncluttered.
- An anomalous configuration (one that differs from the Madelung prediction, which the build computes for this check only)
  becomes a fact: "Breaks the filling rule: 3d5 4s1, not 3d4 4s2".

## 5. Screen
**Plate: a Bohr-style shell diagram, with a mini periodic table as locator.** Reasons for e-ink:
- One glance gives the period (number of rings) and the valence count (dots on the outer ring). It is pure line art
  in black on white, so no dithering, and it stays legible at half and quadrant size and from across a room.
- An orbital-box diagram is the better physics (spin pairs, Hund's rule), but for heavy elements it runs to 15-19 boxes
  in a row. Its 8-12 px arrows break up on a 1-bit panel. It is shown only as a **valence strip** (ns, np,
  (n-1)d, (n-2)f boxes with arrows) in the full view, under the configuration, where it adds the spin picture without
  dominating.
- The rings are labelled "electrons per shell", not orbits, so the plate makes no claim that Bohr orbits are real.
  Geometry: nucleus circle with the symbol, ring radii evenly spaced, dots evenly spaced on each ring, with an angular
  offset per ring so the rings do not line up into spokes. 32 dots on the largest ring at r = 6 still fit.
- Mini periodic table (18 x 7 + f-rows, 118 small squares, the element filled black) in a corner of the plate. It tells a
  chemist at once where the element sits, and costs about 1 kB of SVG built in the markup from `z`.

Full layout: plate left. Right column: kicker; name (large); symbol, Z and mass on one line; configuration (KaTeX) with the
valence strip; hook; **anniversary line on special days**, bold, above the story ("On this day in 1774: Joseph
Priestley freed a new gas by heating mercuric oxide."); story; 2-3 facts; credit. Half: plate + name + symbol +
configuration. Quadrant: a classic periodic-table tile (Z, symbol, name, mass), plus a small "today in 1774" mark on
anniversaries. House font (D-04); framework classes; the SVG is the one graphic.

## 6. Tests (written from this spec by a separate agent, without reading the implementation)
Shells sum to Z for all 118 (fixture: Fe = [2, 8, 14, 2], Og = [2, 8, 18, 32, 32, 18, 8]); configuration reordering
keeps anomalies (Cr, Cu, Pd); config_tex; the assignment rule on fixtures (Es/Fm on 01 Nov -> Es; the four-way
Nh/Mc/Ts/Og case -> Nh on 30 Dec, 28 Nov free; a low-confidence event is ignored; one element per day and at most one
anniversary per element); determinism (same seed gives the same 366-day calendar); 60-day cyclic gap; each element 3
(or 4) times; 02-29 exists; MM-DD keying (a leap-year 1 Mar is the 03-01 file); anniversary line only when local date
= file `mmdd`; "years ago" from the local year; size budget; bad input -> `{ ok: false }`, never throws.


## 7. Amendments (2026-12-02, supersede the draft where they differ)
- **Status:** the draft above came from panel 2 (`plan/reviews/2026-12-01_community-batch/panel2_atom.md`, with the
  candidate table). Decisions D-07; design rule: clean, valuable, plain direct science English.
- **Anniversaries:** use the verified table (primary-source pass 2026-12-02) copied to `data/anniversaries.json`:
  only `high` and `medium` rows count. Excluded: 1952-11-01 Es/Fm (the Ivy Mike test, not a discovery), Db
  1970-02-18 (not supported), all `low` rows. Fluorine: 1886-06-26 (isolation). Davy's 1808-06-30 lecture covers
  Ca, Sr, Ba (and boron the same day): the assignment rule picks one; the others go to the pool. Culture days
  (Hydrogen Day 10-08, Mole Day 10-23 for carbon) count, ranked after scientific events.
- **Weekday check (build):** an Academie des sciences session date must be a Monday and a Royal Society reading
  a Thursday; a mismatch is a build warning naming the row.
- **Local date:** like Number of the Day: two polling URLs (today's and tomorrow's UTC `MM-DD`), the transform
  shows the file whose date equals the local date (closest otherwise). The anniversary line shows only when the
  shown file's date is the local date.
- **Units:** melting and boiling points in degrees C (one decimal at most), density in g/cm^3.
- **Pool:** about 3 appearances per element per year, anniversary included; the spacing rules of section 2.4 hold.
- **Plots (user 2026-12-02: "cool plots and diagrams, maybe orbitals ... take inspiration from materials
  databases"):** the plate is the shell diagram plus a mini periodic table (as drafted). A second panel, below the
  facts on the full view, alternates by local hour between:
  1. **Periodic trend** (replaces the emission spectrum, 2026-12-02): one property across all elements (x = Z),
     the day's element marked. The property rotates by Z mod 3: 0 first ionisation energy (eV), 1 electronegativity
     (Pauling), 2 atomic radius (pm); if the element has no value for it, the next one in that order; elements
     without a value are left out of the curve (Rf-Og have none: curve without a mark). PubChem periodic-table values
     only (public domain). Caption "First ionisation energy across the periodic table (PubChem)".
     *Why not the spectrum:* the NIST Atomic Spectra Database is NIST Standard Reference Data (SRD 78), which is
     copyrighted ("None of our SRD may be reproduced ... without prior permission", nist.gov/srd/public-law), so no
     ASD data is fetched or published.
  2. **Valence orbital:** a 2D cross-section (x-z plane) of the hydrogen-like probability density
     |psi_nlm|^2 of the element's outermost occupied subshell (n, l from the configuration; m = 0; effective
     charge Z_eff from Slater's rules), computed in the build as a small grid (at most 40 x 40, 4-bit levels),
     drawn as shaded cells with the nodal surfaces visible. Caption: the orbital name (for example "3d, m = 0")
     and "hydrogen-like model with Slater Z_eff" (honest: a model picture, not a measured density).
  The transform passes the panel for the current local hour: even hours trend, odd hours orbital (both always exist;
  if one is missing or invalid, the other).
- **Output budget:** 4500 bytes; the orbital grid is sent as one base-16 string per row.

### 7.1 Implementation decisions (build and transform, 2026-12-02; supersede the draft where they differ)
- **Data files:** `data/elements.json` is a checked snapshot of PubChem (numbers, `config_pubchem` as published) and
  Wikidata (name in IUPAC spelling, e.g. Aluminium and Caesium; Wikipedia title; Q-id; discoverers P61), plus our hook.
  `scripts/build-atoms.mjs` reads it, fetches only the Wikipedia intros (6 batched MediaWiki requests), one Wikidata
  query (Z/symbol/name check and the P575 warnings), and checks everything again. Nothing from NIST.
- **Configuration:** "(calculated)" (PubChem's mark on Mt) counts as `predicted` like "(predicted)". Lr stays as
  PubChem publishes it (`[Rn] 5f14 6d1 7s2`), so it is not flagged as anomalous; the anomaly check finds Cr Cu Nb Mo Ru
  Rh Pd Ag La Ce Gd Pt Au Ac Th Pa U Np Cm. The anomaly fact takes the third fact slot.
- **Table layout:** group and period from Z in the 18-column form with Lu and Lr in group 3; La-Yb and Ac-No are
  f-block with group `null` (kicker "Lanthanide · period 6 · f-block").
- **Story:** leading sentences of the "X is a chemical element; it has symbol X and atomic number N" kind are dropped
  (the screen shows symbol and Z), then Molecule's cut (two sentences, at most 260 characters), except that a single
  digit before a full stop ("atomic number 6.") ends a sentence. With the anniversary line the transform keeps whole
  sentences within 180 characters, else cuts at a word with an ellipsis.
- **Anniversary rows** carry `who`, `text` (ours) and an optional `venue`; the weekday check covers
  "Academie des sciences" and "Institut de France" (Monday) and "Royal Society" (Thursday). Culture rows have no
  year on screen: "On this day: Mole Day, ...".
- **Pool tie-break:** at each pool day, most copies left, then the **earliest deadline** (the last day of the
  element's current free window: its next appearance, cyclic, minus the gap), then the seeded rank. The draft rule
  without the deadline failed at 12-24 even with the 30-day fallback; with it, the year fills at the 60-day gap
  with one variety fallback (12-31).
- **Facts:** solid "melts at", gas "boils at", liquid "freezes at" (degrees C); then density (g/cm³), electronegativity
  (Pauling), ionisation energy (eV), discovery (Wikidata discoverers; "et al." for three or more; year only where
  Wikidata has no P61: Zn, Bi, Po, Ra, U).
- **Valence orbital:** the drawn subshell is the occupied one filled last in Madelung order (largest n + l, then n:
  Fe 3d, Cu 3d, Gd 5d, Lu 5d), not the one with the largest n (that would give ns for every d-block metal).
  Hydrogen-like psi_nl0 with integer n (no Slater n*), Z_eff from Slater's rules for that electron, 39 x 39 cells
  (odd, amended 2026-12-02: the middle row and column lie on z = 0 and x = 0, so a nodal plane shows as level 0),
  box half-width = radius holding 99 % of the radial probability (`extent_pm`), shade = round(15 (density/max)^(1/3)).
- **Trend:** the build stores per day `trend: {key, label, unit, min, max, points: [[x, y]], mark: [x, y] | null,
  value}` with x = (Z - 1) / 117 * 1000 and y = (value - min) / (max - min) * 1000 (y up), integers. Coverage: first
  ionisation energy 102, electronegativity 95, atomic radius 99 of 118 elements. `elements.json` gains `radius_pm`
  (PubChem AtomicRadius).
- **Transform output** adds `mmdd`, `predicted`, `valence` (valence strip: per subshell after the core, one character
  per orbital, "2" paired, "1" single, "0" empty) and `panel` (`{type: "trend", label, unit, y_min, y_max, points,
  mark, value, axis_label, caption}` or `{type: "orbital", label, size, extent_pm, rows, caption}`); `credit` is always
  "PubChem · Wikidata (CC0) · Wikipedia (CC BY-SA)".
  Budget steps: shorter story (to 100 characters), then no panel, then no valence strip.
