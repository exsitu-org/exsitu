# exsitu — map

The map's own parts in one list. Code the Next.js app imports or serves stays in
`frontend/` (the build only reads files under it); this folder holds the label build
script and the docs.

| Part | Path |
| --- | --- |
| Country labels (UN and ICJ usage, METHODOLOGY.md "Country labels") | `frontend/public/country-labels.geojson` |
| Label build from Natural Earth (dry run by default, `--self-test`) | `map/build_country_labels.py` |
| Name key that matches origins to labels, and its test | `frontend/lib/country-labels.ts`, `frontend/lib/country-labels.test.ts` |
| Name-key cases shared by the TypeScript test and the build script | `frontend/lib/country-key-cases.json` |
| Old country spellings in shared links → the current name | `frontend/lib/country-names.server.ts` |
| Basemap style (Protomaps, dark) | `frontend/lib/protomaps-dark-style.ts` |
| MapLibre, deck.gl arcs and points, basemap loading | `frontend/lib/map-engine.ts` |
| Tiles, glyphs, icons, geocoding | [BASEMAP.md](BASEMAP.md) |

The ETL writes each origin country's label name to the data with
`etl/normalize/normalize_country_names.py`, which reads the same GeoJSON.

```bash
python map/build_country_labels.py --self-test
python map/build_country_labels.py SOURCE.geojson            # dry run: summary only
```
