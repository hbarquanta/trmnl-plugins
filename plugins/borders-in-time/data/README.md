# Borders in Time: map data

Derived from **historical-basemaps** by Andre Ourednik,
https://github.com/aourednik/historical-basemaps, pinned to commit
`4b5039e50d8d2464b065bd76ad6086cd4597108d` (master on 2026-11-02).

Licence: the source data is GPL-3.0, so the derived files here (`maps/*.svg`, `index.json`) are GPL-3.0 too.
The full licence text is in `LICENSE` (copied from the source repo).

Credit line: "historical-basemaps (A. Ourednik, GPL-3.0)".

Accuracy: read the source README, section "Conceptual limitations and disputed territories"
(https://github.com/aourednik/historical-basemaps#conceptual-limitations-and-disputed-territories).
Borders before the Peace of Westphalia (1648) are approximate; `index.json` sets `precision_note` for those years.

## How the files were made

`scripts/build-maps.mjs --only borders` (spec: `docs/specs/maps-borders-and-adrift.md`):

- 54 world maps (every `geojson/world_*.geojson` at the pinned commit, 123000 BC to 2010), sorted by year.
- Projection: Equal Earth, central meridian 15 E, sphere; mapshaper 0.8.16 (`-proj`), then each ring simplified
  (Douglas-Peucker, 0.2 to 0.9 viewBox units) until the SVG is at most 60 kB where that keeps the coasts
  smooth, else at most 120 kB.
- SVG: viewBox 1000 x 520, no text. Polygons with a NAME are drawn mid grey with black borders; polygons without
  a NAME (land outside any recorded state or culture) light grey; the ocean white.
- `vienna`: the polygon containing Vienna (48.21 N, 16.37 E) on the unsimplified data; where polygons overlap,
  the smallest one wins. `null` when no named polygon contains Vienna. `x`, `y` are viewBox units.
- `n_states`: number of distinct SUBJECTO values in the year's file (states, cultures and peoples as recorded).
