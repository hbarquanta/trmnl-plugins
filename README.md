# trmnl-plugins

Plugins for [TRMNL](https://trmnl.com) e-ink displays, and the data files they load.

## Published plugins

| Plugin | What it shows | Data |
|---|---|---|
| Molecule of the Day | one molecule per day, drawn from its real 3D structure, with a short story | PubChem, Wikipedia |
| Number of the Day | one remarkable number a day (integers, mathematical and physical constants) with what makes it special and a plot | Wikipedia, OEIS, NIST CODATA |
| Equation of the Day | an important equation with its symbols, a computed plot and a short story | Wikidata, Wikipedia |
| Atom of the Day | one element a day: electron shells, its place in the periodic table, a trend plot or its valence orbital, and on 40 days the anniversary of its discovery | PubChem, Wikidata, Wikipedia |

Each plugin lives in `plugins/<name>/`: markup per size and the transform in `src/`, data in `data/`, tests in
`test/`, the spec in `docs/specs/<name>.md`. The build scripts in `scripts/` make the data files; TRMNL fetches them
through jsDelivr (`https://cdn.jsdelivr.net/gh/hbarquanta/trmnl-plugins@<ref>/plugins/...`).

Other folders under `plugins/` hold data files for further plugins (star catalogue, maps, a leaderboard, simulation
code); they are served the same way.

## Licences
- Code (scripts, transforms, markup, tests): MIT, see `LICENSE`.
- Data files carry their sources' licences; each `plugins/<name>/data/README.md` names the source and licence.
  Text from Wikipedia and sequence names from the OEIS are CC BY-SA 4.0, so data files containing them are
  CC BY-SA 4.0 too. The Borders in Time maps are GPL-3.0 (their source's licence).

## Development
`npm ci`, then `node --test 'plugins/*/test/**/*.test.mjs'`.
