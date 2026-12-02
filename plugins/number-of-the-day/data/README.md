# Number of the Day: data

- `numbers.json`: the curated list, one remarkable number per calendar day (366 entries, MM-DD incl. 02-29), with
  our own hook, facts and story, and the sources each claim rests on (`sources`). Built and checked by
  `scripts/build-numbers.mjs` (spec: `docs/specs/number-of-the-day.md`).
- `days/MM-DD.json`: one file per calendar day.
- Sources: Wikipedia (CC BY-SA 4.0), the OEIS (https://oeis.org, CC BY-SA 4.0; digit strings and continued-fraction
  terms), NIST CODATA 2022 (public domain) and MathWorld (facts only). Because entries build on Wikipedia and OEIS
  content, `numbers.json` and `days/*.json` are CC BY-SA 4.0.
