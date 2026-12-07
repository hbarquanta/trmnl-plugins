# Molecule of the Day: data

- `molecules.json`: the curated list (PubChem CID, name, Wikipedia title, category, our own one-line hook; optional `sensitive`).
- `days/MM-DD.json`: one file per calendar date (366, 02-29 included), built by `scripts/build-molecules.mjs`.
- `days/MM-DD-safe.json`: the family-safe calendar (default of the published plugin): the same file, except on days
  whose molecule is flagged `"sensitive": true` in `molecules.json`, which show a replacement molecule.
- Sources: PubChem (NCBI; 3D conformers, formulas, weights; public domain per NCBI policy) and the English Wikipedia
  (the `story` field is the start of the article summary, CC BY-SA 4.0).
- Licence: because the day files contain Wikipedia text, `days/*.json` are CC BY-SA 4.0. The hooks are our own.
