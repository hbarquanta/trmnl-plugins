# Equation of the Day: data

- `equations.json`: the curated list (Wikidata item, name, field, TeX, symbols, our own hook, plot hint).
- `days/NNN.json`: one file per day of the year, built by `scripts/build-equations.mjs`.
- Sources: Wikidata (CC0; the defining formula P2534 where used verbatim, `tex_source: "wikidata"`) and the English
  Wikipedia (the `story` field, CC BY-SA 4.0).
- Licence: because the day files contain Wikipedia text, `days/*.json` are CC BY-SA 4.0. Hooks and symbol meanings
  are our own.
