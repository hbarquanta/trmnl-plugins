# Atom of the Day: data

- `elements.json`: the 118 elements. Numbers and the configuration string come from the PubChem periodic table
  (`https://pubchem.ncbi.nlm.nih.gov/rest/pug/periodictable/JSON`, read 2026-12-01): `config_pubchem` is the string as
  PubChem publishes it, `config` the same subshells reordered by n, then l (never computed from Aufbau), `shells`
  the electrons per shell summed from it (noble-gas cores expanded from PubChem's own core strings), melting and
  boiling points converted from K to degrees C (one decimal). Name, Wikipedia title, Wikidata id and discoverers
  (P61) come from Wikidata (read 2026-12-02); `group`, `period` and `block` follow the 18-column table with Lu and Lr
  in group 3 (La-Yb and Ac-No are f-block, group null). `hook` is our own line, checked against the Wikipedia intro.
- `anniversaries.json`: the verified discovery anniversaries (primary-source pass 2026-12-02), only rows of
  confidence high or medium. Each row keeps its `source` URL and `quote`; `text` and `who` are our own words;
  `venue` names the body for the weekday check of `scripts/build-atoms.mjs`. Culture days (Hydrogen Day, Mole Day)
  store the year of the source page; the day file shows them without a year.
- `days/MM-DD.json`: one file per calendar date (366, 02-29 included) and `index.json` (seed, counts, losers, dates),
  built by `scripts/build-atoms.mjs` (spec: `docs/specs/atom-of-the-day.md`, section 7 amends the draft).

## Sources and licences

| Source | Used for | Terms |
|---|---|---|
| PubChem (NCBI) | mass, configuration, state, melting/boiling point, density, electronegativity, ionisation energy, atomic radius, group block, year discovered; the `trend` panel | NCBI policy: US-government material is public domain; for its molecular databases "NCBI itself places no restrictions on the use or distribution of the data". Credit "PubChem". |
| Wikidata | names, symbols, Wikipedia titles, discoverers (P61), the discovery-date cross-check (P575) | CC0 |
| English Wikipedia | `story` (the first two sentences of the intro after the "is a chemical element" sentence) | CC BY-SA 4.0: the day files contain this text, so `days/*.json` are CC BY-SA 4.0 and the screen credits Wikipedia. |
| Anniversary sources (vanderkrogt.net, Wikipedia, Nature, IUPAC, APS News, Wikisource, energy.gov, moleday.org) | the date, kept as `source` and a short `quote` | Facts only; the shown `text` is our own wording. |

The valence-orbital grid (`orbital`) is computed by the build: hydrogen-like |psi_nl0|^2 in the x-z plane with the
effective charge from Slater's rules (J. C. Slater, Phys. Rev. 36, 57 (1930)), shade = 15 (density / max)^(1/3).
It is a model picture, not a measured density.

The `trend` block plots one PubChem property (first ionisation energy, electronegativity or atomic radius, chosen by
Z mod 3) across all elements that have a value, with the day's element marked.

No NIST data: the NIST Atomic Spectra Database is NIST Standard Reference Data (SRD 78), which is copyrighted
("None of our SRD may be reproduced ... without prior permission", nist.gov/srd/public-law), so the emission-spectrum
panel was dropped and nothing from it is stored here.
