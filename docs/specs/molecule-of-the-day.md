# Spec: Molecule of the Day (`plugins/molecule-of-the-day/`)

One molecule per day, drawn from its real 3D structure, with a short sourced story. Rich, not crowded: one image,
one name, one formula, one story, two or three numbers.

## Data pipeline
1. **Curated list** `plugins/molecule-of-the-day/data/molecules.json`: array of
   `{ cid, name, wiki, category, hook }`, where `cid` is the PubChem CID, `wiki` the English Wikipedia title,
   `category` one of: medicine, life, materials, atmosphere, food & scent, colour, energy, history, curiosity,
   and `hook` our own one-line "why it matters" (max 90 characters, written by us, not copied). Optional
   `sensitive: true` (boolean; since 2026-12-07) marks an entry that the family-friendly default leaves out (store
   checklist: content unsuitable for a 13-year-old is off by default). Flagged (user decision 2026-12-03: keep every
   entry, flag only weapons, drugs and sildenafil): the chemical weapons Mustard gas, Phosgene, Sarin, TCDD (dioxin);
   the controlled or recreational drugs LSD, Cocaine, Morphine, Psilocybin, Tetrahydrocannabinol (THC), Fentanyl,
   Diazepam; and Sildenafil. Explosives and poisons stay unflagged.
2. **Build script** `scripts/build-molecules.mjs` (Node, run by hand or in CI, never at render time). For each entry:
   - PubChem 3D conformer: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/<cid>/record/JSON?record_type=3d`
     -> atoms (element, x, y, z in Angstrom) and bonds (pairs, order). If there is no 3D record, use the 2D
     record (`record_type=2d`, z = 0) and set `dims: 2`.
   - PubChem properties: `.../compound/cid/<cid>/property/MolecularFormula,MolecularWeight,IUPACName/JSON`.
   - Wikipedia summary: `https://en.wikipedia.org/api/rest_v1/page/summary/<wiki>` -> `extract` (plain text).
   - Checks: the CID resolves, the formula from atoms matches `MolecularFormula`, the Wikipedia page exists and is not
     a disambiguation; the build fails on any mismatch (no silent bad data).
   - Writes `plugins/molecule-of-the-day/data/days/<MM-DD>.json` for the 366 calendar dates (02-29 included), cycling
     through the list in a fixed shuffled order (seeded, reproducible), and `data/index.json` (count, build date).
     Cycle day N goes to the date that is day N of the leap year 2028 (`monthDayOfLeapDay`), so every date keeps the
     molecule its day-of-year file `<NNN>.json` had before 2026-12-02 (in a leap year). Each file carries its date as
     the first field `date`. Nothing is written if any check fails.
   - **Family-safe calendar** (added 2026-12-07, store checklist; user 2026-12-03 keeps every molecule): also writes `data/days/<MM-DD>-safe.json` for the same 366 dates.
     On a day whose molecule is not sensitive it is byte-identical to `<MM-DD>.json` (the day mapping of those days
     is unchanged); on a sensitive day it is a replacement molecule with that day's `date`, taken only from the
     harmless categories (`CONFIG.safeReplacementCategories`: life, food & scent, colour, atmosphere, curiosity)
     without the toxins Tetrodotoxin and Batrachotoxin (2026-12-07: a stand-in for a drug must not be a poison or an
     explosive; `buildSafeSchedule` takes this as its `allow` filter). Replacements (`buildSafeSchedule`) are filled in calendar order, each from a seeded shuffle of those
     molecules (seed `CONFIG.safeSeed`): the first one that was not used as a replacement within
     30 days and is not shown on any other day within 10 days of the safe calendar (distances on the circular year,
     12-31 next to 01-01); if none fits, the 30-day rule is dropped first, then the 10-day rule. The plain
     `<MM-DD>.json` files are not affected by the flag.
   - Each day file at most 12 kB. Heavy molecules (> 60 heavy atoms) are excluded at build time.
3. **Polling and day choice** (changed 2026-12-02, same scheme as Number of the Day v2; before, one URL keyed by the
   UTC day of the year `%j`, so installers far from UTC saw the day change at the wrong local time, store panel).
   Two URLs, today's and tomorrow's UTC date as MM-DD, served by jsDelivr from the public repo, each followed by the
   family-safe suffix `SUFFIX` = `{{ include_sensitive | default: "no" | replace: "yes", "" | replace: "no", "-safe" }}`
   (since 2026-12-07):
   - `.../plugins/molecule-of-the-day/data/days/{{ "now" | date: "%m-%d" }}SUFFIX.json` (IDX_0)
   - `.../plugins/molecule-of-the-day/data/days/{{ "now" | date: "%s" | plus: 86400 | date: "%m-%d" }}SUFFIX.json` (IDX_1)
   `include_sensitive` is a select custom field ("Include weapons and drugs", options no/yes, default "no",
   `store/custom_fields.yml`); TRMNL substitutes custom field values in polling URLs (template guide, section
   "Custom fields": "they can also be used in polling URLs: `https://api.example.com/data?key={{ api_key }}`").
   "no" or unset gives `-safe` (the published default), "yes" gives the full calendar. Our own device sets the field
   to "yes", so it keeps showing every molecule. The transform needs no change: both files have the same shape.
   (base `https://cdn.jsdelivr.net/gh/hbarquanta/trmnl-plugins@main`; the `date` filter reads the integer from `plus`
   as a Unix timestamp, see `number-of-the-day.md`). The transform shows the file whose `date` equals the local date
   (`trmnl.user.time_zone_iana`, fallback Europe/Vienna); if neither does, the one closest to it (days on a leap-year
   circle, a tie goes to IDX_0); a missing file or one without a drawable molecule is skipped, so one file alone is
   shown whatever its date. A file without a valid `date` counts as farther than any dated one.

## Day file shape
```js
{ date,                                                // "MM-DD", the calendar date of the file (since 2026-12-02)
  cid, name, category, hook, formula, weight,           // weight in g/mol, number
  iupac, story,                                         // story: Wikipedia extract, plain text
  atoms: [[el, x, y, z], ...], bonds: [[i, j, order], ...], dims: 3 | 2,
  source: { pubchem: "https://pubchem.ncbi.nlm.nih.gov/compound/<cid>", wiki: "<url>" } }
```

## Transform (`src/transform.js`, CommonJS, L-05)
Input: `{ IDX_0, IDX_1, trmnl: { user: { time_zone_iana } } }`; each IDX is a day file, `{ data: <json string> }` or
missing. For backward compatibility an input without IDX_0 and IDX_1 is read as the single day file (parsed object,
or `{ data: <json string> | object }`), the only candidate. Day choice as in "Polling and day choice" above
(`pickDay`, exported with `localMonthDay`).
Output (at most 4500 bytes):
```js
{ ok, name, category, hook, formula_tex, weight /* g/mol, 2 decimals */, story, n_atoms, heavy_atoms,
  atoms: [[cx, cy, r, shade, label], ...],   // projected, painter-sorted back to front
  bonds: [[x1, y1, x2, y2, w], ...],         // projected, drawn before the atoms they connect
  credit: "PubChem · Wikipedia (CC BY-SA)" }
```
Rules:
1. **Rotation:** rotate about the vertical axis by `15 deg x local hour` and tilt 20 deg about the horizontal axis, so
   the molecule turns slowly through the day. `dims: 2` -> no rotation.
2. **Projection:** orthographic; centre the molecule on its centroid; scale so the projected extent fits a 1000 x 1000
   box (coordinates as integers 0..1000; the markup scales the box). Atom radius `r` from a fixed per-element table
   (H small, C medium, heavier larger; CPK-like ratios), scaled with the same factor.
3. **Shade:** grey level from depth and element: heavy atoms 0..9 (front 0, back 9), hydrogens 10..15 (front 10,
   back 15), so H is always the lightest group. Labels: element symbol for heteroatoms
   (N, O, S, P, halogens, metals), empty for C and H.
4. **Hydrogens:** keep them unless `n_atoms > 40`, then drop H atoms and their bonds.
5. **Painter's order:** atoms sorted back to front; each bond listed with its endpoints shortened to the atom radii; a
   bond whose shortened length is <= 0 (hidden behind its own atom in this view) is omitted.
6. **formula_tex:** `C_{9}H_{8}O_{4}` style (subscripts for counts > 1), from `formula`.
7. **story:** first two sentences of the Wikipedia extract, at most 260 characters, cut at a sentence end where possible
   (same sentence rule and abbreviation list as Wien Fakten).
8. **Size budget:** if the output exceeds 4500 bytes, drop hydrogens; if still too large, round coordinates to
   multiples of 2; never throw; on bad input `{ ok: false, message: "No molecule today" }`.

## Markup
Science series Template A "Plate" (panel 3 of `plan/reviews/2026-12-01_community-batch/`, D-07); the shared parts
(house font, KaTeX loader, icon, title bar, empty state, credit, type scale) come from `snippets/series-core.liquid`
through `scripts/sync-series.mjs`.
- **Full:** the molecule large on the left (7 of 12 columns; inline `<svg viewBox="-70 -70 1140 1140">` around the
  1000 box, so outer atoms are never cut: bonds as lines, atoms as circles back to front, heteroatom labels), on the
  right: category as kicker, name (the hero text), formula (KaTeX, upright), hook (bold), story (regular; bold on
  1-bit), divider, fact rows "Molar mass | 334.4 g/mol" and "Atoms | 41", credit line.
- **Greys:** on 4-bit and up the atom fill is `shade` mapped to the 16 greys. On 1-bit (a threshold would turn the
  greys into black or white at random) the atoms are drawn as line art instead: labelled atoms solid black with a
  white label, carbons white with a black outline (thicker in front), hydrogens white with a thin outline; switched
  by the framework classes `1bit:hidden` / `hidden 1bit:block` on two SVG groups.
- **Half horizontal:** molecule (3 of 12) and kicker, name, formula left-aligned. **Half vertical:** molecule on top,
  kicker, name, formula centred. **Quadrant:** molecule and name.
- House font (D-04); framework classes; the SVG is the one allowed graphic.

## Tests (to be written from this spec by a separate agent)
Projection keeps all atoms inside 0..1000; painter order is back to front; rotation by hour changes coordinates and
is periodic over 24 h; 2D molecules are not rotated; hydrogen dropping above 40 atoms; formula_tex; story cut;
size budget; bad input; the build script's formula check fails on a mismatch (unit test with a fixture).
Day choice (2026-12-02): the file whose date is the local date is shown, across zones (east and west of UTC, around
UTC midnight); closest date otherwise, tie to IDX_0; a missing or invalid file is skipped; the single-file and
`{ data }` inputs still work. The build writes 366 files named `MM-DD.json` whose `date` field equals the name, and
cycle day N lands on day N of 2028.
Family-safe option (2026-12-07): `checkEntry` rejects a non-boolean `sensitive`; the build writes 366
`MM-DD-safe.json` whose `date` equals the name; no safe file holds a sensitive molecule; a non-sensitive day's safe
file is identical to its plain file; a replacement is not reused within 30 days nor shown within 10 days elsewhere in
the safe calendar (`buildSafeSchedule`, with a fallback when the list is too short); `buildSafeSchedule` is
deterministic (same input, same output) and throws when every molecule is sensitive; `circularDayDistance` wraps
12-31 to 01-01; the polling suffix expression gives `-safe` for "no" and unset and `` for "yes".
