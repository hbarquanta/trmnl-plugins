# Vienna Adrift: map data

Reconstructed coastlines and Vienna's reconstructed position from the **GPlates Web Service** (GWS,
https://gws.gplates.org, EarthByte, University of Sydney), plate model **MERDITH2021** (paleomagnetic reference
frame), 0 to 540 Ma in steps of 10 Myr (55 steps).

Credit line: "Plate model: Merdith et al. 2021 via GPlates Web Service (EarthByte)".

Model reference: Merdith, A. S., Williams, S. E., Collins, A. S., et al. (2021). Extending full-plate tectonic
models into deep time: Linking the Neoproterozoic and the Phanerozoic. Earth-Science Reviews 214, 103477,
https://doi.org/10.1016/j.earscirev.2020.103477.

## Licence

- Model data: the Zenodo records of the Merdith 2021 plate model are all licensed **CC BY 4.0** (checked
  2026-12-01 through the Zenodo API: versions 1.1 (10.5281/zenodo.4320873), 1.1a (10.5281/zenodo.4450249),
  1.1b (10.5281/zenodo.4485738) and 1.2.4 (10.5281/zenodo.13635864), access "open"). CC BY 4.0 allows
  redistribution and adaptation with attribution; the credit line and the reference above give it.
  GWS does not say which record version it serves; every version found carries the same licence.
- The derived files here (`maps/*.svg`, `index.json`) are adaptations of that data (projected, simplified,
  restyled) and are shared under CC BY 4.0 as well.
- GWS itself is software under GPL-2.0 (github.com/GPlates/gplates-web-service); its responses are model output,
  not GWS code.

## How the files were made

`scripts/build-maps.mjs --only adrift` (spec: `docs/specs/maps-borders-and-adrift.md`), at build time only:

- Per step: `reconstruct/reconstruct_points/?lons=16.37&lats=48.21&time=<Ma>&model=MERDITH2021` and
  `reconstruct/coastlines/?time=<Ma>&model=MERDITH2021`, one request per 2 s. The unversioned base URL is used:
  the `/v1/` prefix shown in the GWS docs answered 404 on 2026-12-01 (server `/version/`: v1.0.0).
- Projection: Equal Earth on a sphere, central meridian = Vienna's reconstructed longitude at that step (Vienna
  sits on the centre line), mapshaper 0.8.16; rings simplified (Douglas-Peucker) until the SVG is small.
- SVG: viewBox 1000 x 520, no text; the GWS coastline polygons (one per terrane) are merged first
  (mapshaper `-dissolve2`), then drawn grey with dark coastlines on a white ocean.
- `index.json` entries: `ma`, `file`, `lat`, `lon` (degrees, reconstructed), `x`, `y` (viewBox units), `period`
  (ICS International Chronostratigraphic Chart v2023/09; a boundary age belongs to the younger period),
  `track` (Vienna at the previous 5 steps, i.e. 50 to 10 Myr younger, in that order so the line ends next to
  the marker; fewer points below 50 Ma; in this step's projection).
- Longitude in a paleomagnetic frame is not constrained by the data (radial symmetry of the field); only the
  latitude is meaningful. Plate models differ by up to tens of degrees.
