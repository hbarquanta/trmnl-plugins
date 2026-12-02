# Spec: Molecule of the Day (`plugins/molecule-of-the-day/`)

One molecule per day, drawn from its real 3D structure, with a short sourced story. Rich, not crowded: one image,
one name, one formula, one story, two or three numbers.

## Data pipeline
1. **Curated list** `plugins/molecule-of-the-day/data/molecules.json`: array of
   `{ cid, name, wiki, category, hook }`, where `cid` is the PubChem CID, `wiki` the English Wikipedia title,
   `category` one of: medicine, life, materials, atmosphere, food & scent, colour, energy, history, curiosity,
   and `hook` our own one-line "why it matters" (max 90 characters, written by us, not copied).
2. **Build script** `scripts/build-molecules.mjs` (Node, run by hand or in CI, never at render time). For each entry:
   - PubChem 3D conformer: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/<cid>/record/JSON?record_type=3d`
     -> atoms (element, x, y, z in Angstrom) and bonds (pairs, order). If there is no 3D record, use the 2D
     record (`record_type=2d`, z = 0) and set `dims: 2`.
   - PubChem properties: `.../compound/cid/<cid>/property/MolecularFormula,MolecularWeight,IUPACName/JSON`.
   - Wikipedia summary: `https://en.wikipedia.org/api/rest_v1/page/summary/<wiki>` -> `extract` (plain text).
   - Checks: the CID resolves, the formula from atoms matches `MolecularFormula`, the Wikipedia page exists and is not
     a disambiguation; the build fails on any mismatch (no silent bad data).
   - Writes `plugins/molecule-of-the-day/data/days/<NNN>.json` for day-of-year NNN = 001..366, cycling through
     the list in a fixed shuffled order (seeded, reproducible), and `data/index.json` (count, build date).
   - Each day file at most 12 kB. Heavy molecules (> 60 heavy atoms) are excluded at build time.
3. **TRMNL polling URL** (one URL, served by jsDelivr from the public repo):
   `https://cdn.jsdelivr.net/gh/hbarquanta/trmnl-plugins@main/plugins/molecule-of-the-day/data/days/{{ "now" | date: "%j" }}.json`
   (UTC date: the molecule changes at 01:00/02:00 local, accepted; see L-09.)

## Day file shape
```js
{ cid, name, category, hook, formula, weight,           // weight in g/mol, number
  iupac, story,                                         // story: Wikipedia extract, plain text
  atoms: [[el, x, y, z], ...], bonds: [[i, j, order], ...], dims: 3 | 2,
  source: { pubchem: "https://pubchem.ncbi.nlm.nih.gov/compound/<cid>", wiki: "<url>" } }
```

## Transform (`src/transform.js`, CommonJS, L-05)
Input: the day file (parsed object, or `{ data: <json string> }`), plus `trmnl.user.time_zone_iana`.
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
