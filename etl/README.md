# exsitu — ETL

Python pipelines for ingesting, geocoding, and normalising collection data from museum APIs into the exsitu PostGIS database.

---

## Structure

```
etl/
├── sources/                     # One resolver/importer per institution
│   ├── scrape_smb_am_api.py     # Staatliche Museen zu Berlin — Antikensammlung resolver
│   ├── smb_event_selection.py   # SMB: which museum-digital event is the origin
│   ├── scrape_met_api.py        # Metropolitan Museum of Art resolver
│   ├── scrape_vam.py            # Victoria and Albert Museum resolver
│   ├── scrape_aic_api.py        # Art Institute of Chicago resolver
│   ├── scrape_europeana.py      # Europeana resolver — institutions via Europeana, non-European origins only
│   ├── check_europeana_images.py  # Finds Europeana image URLs that do not load (objects are left out)
│   ├── backfill_europeana_fields.py # After import: country/city, museum locality, licence, inventory number
│   ├── scrape_rijks.py          # Rijksmuseum resolver (OAI-PMH)
│   ├── scrape_si.py             # Smithsonian Open Access resolver — Asian Art, American Indian, NMNH Anthropology
│   ├── scrape_smithsonian.py    # Smithsonian CC0 images — Cooper Hewitt, Asian Art, African American History and Culture
│   ├── import_smithsonian.py    # Loads the result of scrape_smithsonian.py into museum_objects
│   ├── si_points.py             # Smithsonian: county, state and place points from GeoNames allCountries
│   ├── scrape_penn.py           # Penn Museum resolver — CSV and record pages, by section
│   ├── scrape_joconde.py        # French museums — artifacts of non-European domains in the Joconde open data
│   ├── scrape_mqb.py            # Musée du quai Branly mapper — catalogue records, without pictures
│   ├── import_mqb.py            # Musée du quai Branly: mqb_objects.json → museum_objects (upsert, several places)
│   ├── scrape_wmw.py            # Weltmuseum Wien resolver — object pages from the sitemap
│   ├── import_wmw.py            # Weltmuseum Wien: wmw_objects.json → museum_objects (upsert)
│   ├── scrape_louvre.py         # Musée du Louvre resolver — record JSON from collections.louvre.fr
│   ├── louvre_map.py            # Musée du Louvre: record cache → louvre_objects.json (places, dates)
│   ├── import_louvre.py         # Musée du Louvre: louvre_objects.json → museum_objects (upsert)
│   ├── scrape_cma.py            # Cleveland Museum of Art resolver — open access API
│   ├── scrape_walters.py, import_walters.py  # The Walters Art Museum
│   └── …                        # Per-institution image and record refreshes
├── normalize/                   # Place pipeline: geocoding, names, points
│   ├── postgis_geocoder.py      # Geocoding pipeline (local PostGIS gazetteer)
│   ├── import_gazetteer.sh      # Loads a GeoNames extract into gazetteer_places
│   ├── normalize_place_names.py # Place name normalization + deduplication
│   ├── normalize_country_names.py # One spelling per country_en: the map's country label name
│   ├── fill_place_name_normalized.py # Fills remaining NULLs from city_en (map/MCP grouping)
│   ├── normalize_place_labels.py  # Clean display labels (strip/translate tags), flags for review
│   ├── build_mcp_gazetteer.py   # GeoNames lookup for the MCP server's place precision
│   └── …                        # Origin points, region points, split origins, present-day names
├── audit/                       # Checks against the source records and GeoNames
│   ├── audit_places.py          # Finds wrong labels (Lagos → Laos) and wrong-country coordinates
│   └── …
├── wikidata/                    # Wikidata/GeoNames identifiers for the linked-data API
├── fixes/                       # One-off corrections, kept for the record
└── requirements.txt             # Python dependencies
```

Run the scripts from `etl/` (`python sources/scrape_vam.py`). Data, caches and `reports/`
stay in `etl/` itself, and `data/gazetteer/` holds the GeoNames files. A script imports
another as `<folder>.<module>` (`from audit.audit_places import get_conn`); each adds
`etl/` to `sys.path` first. The map's country labels are built by
`map/build_country_labels.py` (see [map/README.md](../map/README.md) and METHODOLOGY.md).

---

## Prerequisites

- Python 3.10+
- PostgreSQL 16+ with PostGIS and the exsitu schema applied
- A `.env` file at the project root (or in `etl/`) with DB credentials

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=exsitu_db
DB_USER=exsitu
DB_PASSWORD=yourpassword
```

Install dependencies:

```bash
cd etl
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

---

## Running a resolver

Resolvers that use a database read credentials from the environment.

**Staatliche Museen zu Berlin — Antikensammlung**

```bash
python sources/scrape_smb_am_api.py
```

**Metropolitan Museum of Art**

```bash
python sources/scrape_met_api.py
```

**Victoria and Albert Museum**

```bash
# All non-European collections
python sources/scrape_vam.py

# Single collection, dry-run
python sources/scrape_vam.py --collection east-asia --dry-run

# Resume from page 5
python sources/scrape_vam.py --collection south-asia --start-page 5
```

**Institutions via Europeana**

Europeana is the access route, not a collection: every record is attributed to its `dataProvider`
and links to the institution's own page (`edmIsShownAt`). Only objects whose origin the institution
places outside Europe, with a museum location and an image that loads, are kept.

```bash
export EUROPEANA_API_KEY=...          # your own key; never commit it
python sources/scrape_europeana.py                         # dry run: counts per dataProvider
python sources/scrape_europeana.py --apply                 # full scan → europeana_objects.json (+ flagged)
python sources/check_europeana_images.py                   # per-image check for mixed hosts
python sources/scrape_europeana.py --apply --finalize-only # rebuild from the last scan, no fetching
```

`europeana_image_groups.json` holds the browser sample verdict per institution and image host
(images that fail in a browser: TIFF, viewer pages, 404/403, hotlink-blocked). Then import with
`backend/scripts/importData.js` (copy the output to `data/museum_objects.json`), run
`backfill_europeana_fields.py --apply`, then `SELECT refresh_geospatial_views();`.

### Smithsonian Open Access

**Not imported (2026-10-23).** The open data links almost no photographs: none for NMNH
Anthropology, and the American Indian museum's few CC0 photographs are of its "Non-Indian"
records. The museums' own pages show photographs under the Smithsonian's usage conditions, but
neither the bulk files nor the Open Access API (api.si.edu) link to them. The resolver is kept for
a later source of image links.

`scrape_si.py` reads the Smithsonian's CC0 bulk metadata on AWS (no API key) for three units:
`fsg` (National Museum of Asian Art), `nmai` (National Museum of the American Indian) and
`nmnhanthro` (NMNH Anthropology). Origin is the record's geoLocation (country → state → county →
city), resolved by exact GeoNames lookup; a point only for a uniquely named town. Korea, Tibet and
multi-country places go to `si_flagged.json` for review. Asian Art objects of US or European origin
(the Freer's American paintings) are left out. Only CC0 images are linked.

```bash
python sources/scrape_si.py --unit fsg --limit 20     # dry run, sample
python sources/scrape_si.py --apply                   # all units → si_objects.json (+ si_flagged.json); ~1.9 GB cached in si_cache/
python sources/si_points.py                           # dry run: point levels, si_points_review.json sample
python sources/si_points.py --apply                   # → si_objects_points.json
```

Most NMNH and American Indian origins name a county or a state, not a town. `si_points.py` places
every record by exact name in GeoNames allCountries (`data/gazetteer/allcountries/allCountries.zip`,
download from download.geonames.org): town or site inside the record's state and county, else the
county, else the state; the label is the matched GeoNames name, with the state added for names that
occur in several states ("Bethel, Alaska"). Country-only records get no point here.

### Smithsonian CC0 images

`scrape_smithsonian.py` reads the same bulk metadata for `chndm` (Cooper Hewitt), `fsg` (National
Museum of Asian Art) and `nmaahc` (African American History and Culture) and keeps only records with
a CC0 image; it links the image and copies none. It writes JSON files and no database rows.

```bash
python sources/scrape_smithsonian.py fetch          # one file per second → data/smithsonian/, resumable, stops on 403/429
python sources/scrape_smithsonian.py map --write    # → data/smithsonian/smithsonian_{objects,review,flagged,…}.json
python -m unittest tests.test_scrape_smithsonian
```

- Origin is the place made or found (`made in`, `Origin`, `Place made`; `Place captured` for
  photographs only). Places used, depicted, published or without a role go to review.
- Artifacts from Europe, the US or Canada are mapped only when the record states the maker's
  community in the museum's own words (quoted in `place_review_smithsonian.json`), or when they are
  ancient Greek or Roman.
- Places: the desk-review table first, then exact GeoNames names inside the country, else the wider
  area or country with a flag. Several countries, or a historical area over several: no point.
- Possible human remains, sensitivity notices and unclear Israel/Palestine values are held.
- `makers_to_review` lists records whose maker entry names a European, US or Canadian nationality. They
  are imported: nearly all are sketches drawn on the spot by travelling artists.
- `import_smithsonian.py` loads the result; then run `after_import.py` and `fixes/complete_places.py`.
- The museums' own pages answered plain requests with a bot check (HTTP 403, 2026-12-23): open a
  sample of `source_link`s in a browser before importing.

### Weltmuseum Wien

No API or data dump: `scrape_wmw.py` lists the object pages from the museum's sitemap (robots.txt
allows them) and reads each page once, at about one request per second (~50,700 pages, ~14 h,
resumable). Origin is the page's "Geography" path (place of production): paths in Europe are left
out; the last level is placed on a single exact GeoNames match in the path's country (town, island
or site, label: the GeoNames name, "Kairo" → Cairo; else a first/second-level region, label: the
museum's name), searched in GeoNames allCountries (`data/gazetteer/allcountries/allCountries.zip`).
Otherwise the record keeps the country and the point existing records use for it (where they
disagree, the one nearest the map's country label; where there is none, the label point). Records
without a country or a point are indexed without one and also listed in `wmw_flagged.json`.
`wmw_countries.json` maps the museum's German country names. Images are the pages' own `/pics/`
files (CC BY-NC-SA 4.0), resized through `/api/proxy/img`.

```bash
python sources/scrape_wmw.py enumerate                # object page URLs from the sitemap
python sources/scrape_wmw.py fetch                    # cache → wmw_details.jsonl (resumable)
python sources/scrape_wmw.py map --dry-run            # counts + sample records
python sources/scrape_wmw.py map                      # → wmw_objects.json (+ wmw_flagged.json)
python sources/import_wmw.py                          # dry run; --apply to write, then the place pipeline
```

### Cleveland Museum of Art

Uses the museum's [open access API](https://openaccess-api.clevelandart.org/), for the departments
listed in `DEPARTMENTS`. Only the link to the web image is kept, and only for CC0 records; copyrighted
records and records without an image are indexed without one.

```bash
python sources/scrape_cma.py fetch                    # cache → data/cma/cma_pages.jsonl (resumable)
python sources/scrape_cma.py map                      # counts only
python sources/scrape_cma.py map --write              # → cma_objects.json and the review files
python -m unittest discover -s tests -p test_scrape_cma.py
python sources/import_cma.py                          # dry run; --apply to write, then the place pipeline
```

The fetch makes at most one request per second. HTTP 403, 429 or a bot check stop it at once.

Origin is the find spot, else the place in the culture text. `place_review_cma.json` is a
desk-reviewed table of names the exact GeoNames lookup cannot place, and of peoples, styles and
rulers it must not look up. A town comes before its province; a building goes under its town. A place
that is not found goes to the wider area or the country and is flagged. "Probably" becomes a trailing
"?". Places in several countries get no country and no point; a record without any place text is
unlocated.

A photograph whose culture is only the photographer's country takes the photographed place its title
(or its album's title) names: `photographs` in the review table.

`cma_review.json` holds the records left out: European origins (Islamic Spain, Dagestan and the
Caucasus are in), United States and Canada without a named Indigenous or diaspora community,
textiles, photographs and contemporary artworks that do not say whether they are European, and
forgeries. Titles are
the museum's own; one that may name a maker or former owner is replaced by the artifact type and
listed in `cma_titles_to_review.json`.

### Penn Museum

Phase 1 uses the African and Oceanian curatorial sections of the [Penn Museum collections
CSV](https://collections.penn.museum/collections/objects/data.php) (CC BY 4.0). The CSV has no
images, so `fetch` reads each record page once and keeps the link of its main `_800.jpg` image.
Records named "Debitage" (3,060 stone waste flakes) are left out.

```bash
python sources/scrape_penn.py enumerate --download
python sources/scrape_penn.py fetch                            # 200 random pages
nohup caffeinate -is python3 -u sources/scrape_penn.py fetch --all >> data/penn/fetch.log 2>&1 &
python sources/scrape_penn.py map --all --write-reports        # counts, penn_objects.json, review files
python -m unittest discover -s tests -p test_scrape_penn.py
python sources/import_penn.py                         # dry run; --apply to write, then the place pipeline
```

The fetch makes at most one request per second and is resumable: run it again to continue or to
retry skipped pages. Network errors and 5xx are retried, an unreadable page is skipped (five in a
row stop the run), and HTTP 403, 429 or a bot check stop it at once.

Origin is the CSV's `placeName` path. `place_review_penn.json` is a desk-reviewed table of path
parts the exact lookup cannot place (Java, Sarawak, Kasai District, Truk Islands), with the
present-day country and the region point existing records use. Other parts need an exact GeoNames
match inside the country, from the most precise part up. A record whose place is not found goes to
the next wider area or its country and is flagged. "(uncertain)" becomes a trailing "?". Areas of
several countries (New Guinea, Borneo, Africa) stay without a country and a point.

After the import skip `normalize_place_names.py`: it would label "New Guinea" as Papua New Guinea.

Donor, collector and maker names are never mapped. A record with the museum's own
sensitivity notice is held back. One that mentions human remains is mapped as Penn shows it. Both
are listed in `penn_review.json`, and source titles in `penn_titles_to_review.json`.
Records without an image are mapped with an empty image. Images may be shown for non-commercial
use with the credit "Object [number]. Courtesy of the Penn Museum."
([terms](https://www.penn.museum/about/statements-and-policies/terms-and-conditions)).

The American section (165,586 records) has its own cache and files, `penn_american_*`:

```bash
python sources/scrape_penn.py fetch --sections american --all
python sources/scrape_penn.py map --sections american --all --write-reports   # → penn_american_objects.json
python sources/import_penn.py -i data/penn/penn_american_objects.json         # dry run; leaves the other sections alone
```

Its places come from the `american` table of `place_review_penn.json`, then from exact GeoNames names
inside the country, state and county the record names. Artifacts the museum attributes to European or
settler makers are left out and listed in `penn_american_makers_review.json`.

### Musée du quai Branly – Jacques Chirac

The catalogue records behind [collections.quaibranly.fr](https://collections.quaibranly.fr)
(304,598), kept in `data/mqb/records.jsonl`: number, title, thesaurus place, dates, department.
The museum asks for its permission before a picture is shown, so **no picture address is stored**;
an artifact shows as its inventory number and links to the museum's own page.

```bash
python sources/scrape_mqb.py                 # dry run: counts and the names without a place
python sources/scrape_mqb.py --write         # → data/mqb/mqb_objects.json
python -m unittest discover -s tests -p test_scrape_mqb.py
python sources/import_mqb.py                 # dry run; --apply to write, then after_import.py
```

French names are read against `joconde_places.json` and `mqb_places.json` (desk review), then as exact
GeoNames names inside the country and region the record names. A record that names several places is
shown at each. Left out: origin in Europe, casts, frames and stands, and the prints, paintings and
other European works about the colonies. `normalize_place_names.py` is not run on these records.

### French museums (Joconde)

The [Joconde CSV](https://www.data.gouv.fr/datasets/collections-des-musees-de-france-base-joconde)
of the Ministry of Culture (Licence Ouverte 2.0, about 1.08 million rows) is the access
route; each record is attributed to its own museum and town. In scope are artifacts whose
`Domaine` names Africa, Asia, Oceania, the Americas, Egypt or the Islamic world. The musée
du Louvre is left out (indexed from its own site) and its deposits elsewhere are marked.

```bash
python sources/scrape_joconde.py rows                # stream the CSV once, keep the rows in scope
python sources/scrape_joconde.py map                 # dry run: counts per museum, place levels, unresolved names
python sources/scrape_joconde.py map --louvre louvre_objects.json --write  # local review files, no database
python sources/scrape_joconde.py fetch               # 200 record pages: image links and photo credits
python sources/scrape_joconde.py images              # rights report of those pages
python -m unittest discover -s tests -p test_scrape_joconde.py
```

The origin is the place of making or finding, else the place of use; the qualifiers in the
source ("lieu de création", "lieu d'utilisation", …) decide. A place of collecting alone is
not an origin (no point), and a place the source marks with "?" keeps the mark. French names go through `sources/joconde_places.json` (desk review), then exact
GeoNames names inside the country. Everything is written to the ignored `data/joconde/`:
`joconde_flagged.json` (places without a point, homonyms), `joconde_review_*.json` (European
origin or school, texts that may name a person) and `joconde_louvre_overlap.json`. The source title is mapped for search and export; one that may name a person gives way to the
artifact type. Makers, collectors and former owners are not mapped. Records without a place are unlocated.

The map step leaves `img_url` null; `import_joconde.py` adds the images. They are shown from the
museum's or POP's own server with POP's credit, never copied. Images whose credit asks for
permission or reserves rights, and works of artists still under copyright, are left out; since
2027-01-01 so is every image whose credit names no open licence (the credit is kept). [POP's terms](https://pop.culture.gouv.fr/conditions-generales-utilisation)
(5.3) make images under third-party rights subject to prior authorisation. `fetch` keeps
only links and credits in `joconde_images_held.jsonl`, for local reference: no image file is
downloaded. It reads at most one page
a second, resumes from its cache and stops at once on HTTP 403, 429 or a bot check. 
```bash
python sources/fetch_parismusees_images.py           # full-size addresses of the CC0 images of Paris Musées
python sources/import_joconde.py                     # dry run; --apply to write, then the place pipeline
```

Common flags available on all resolvers:

| Flag | Description |
|------|-------------|
| `--dry-run` | Print mapped records without writing to the DB |
| `--max-pages N` | Limit pages fetched (useful for testing) |
| `--output path.jsonl` | Write a local JSONL dump alongside DB insert |

---

## Geocoding pipeline

`postgis_geocoder.py` resolves place names to coordinates by calling the `geocode_place()` / `reverse_geocode()` SQL functions against the local `gazetteer_places` table (fast, no rate limits, no external calls). Resolvers that don't wire up a `PostGISGeocoder` fall back to Nominatim instead.

> **Status (2026-07-17):** `013_add_gazetteer_geocoding.sql` is currently **disabled** (`.sql.disabled`) in production. Production already has its own `geocode_place()` / `reverse_geocode()` functions and a different schema for them, created directly against the DB at some point outside of any tracked migration — 013's `CREATE OR REPLACE FUNCTION` conflicts with those (different return columns) and crash-loops Strapi on boot if applied as-is. Do not re-enable 013 without first reconciling it against whatever prod's untracked functions actually do. Locally this isn't an issue if your dev DB never had those legacy functions — check `\df geocode_place` before applying.

Before first use (local only, see status note above), apply `backend/database/migrations/013_add_gazetteer_geocoding.sql` and populate the gazetteer:

```bash
./normalize/import_gazetteer.sh
```

This downloads GeoNames' `cities500` extract plus country/admin1 reference tables and loads them into `gazetteer_places`. Skip this and `gazetteer_places` stays empty — every resolver will silently fall back to Nominatim (slow, rate-limited) with no error.

`postgis_geocoder.py` reads DB credentials from `DATABASE_HOST` / `DATABASE_PORT` / `DATABASE_NAME` / `DATABASE_USERNAME` / `DATABASE_PASSWORD` (not the `DB_*` vars above).

```bash
# One-off lookup / smoke test
python normalize/postgis_geocoder.py "Istanbul"
python normalize/postgis_geocoder.py --reverse 41.0082 28.9784
```

---

## Place name normalisation

`normalize_place_names.py` applies a priority-ordered normalization pipeline:

1. Lookup table — German forms, historical names, spelling variants → canonical English
2. Language detection — falls through to fuzzy match if unresolved
3. Fuzzy deduplication — `rapidfuzz` token-sort ratio ≥ 88 against existing normalized values
4. Descriptive phrase / stopword filter → sets `place_name_normalized = NULL`

```bash
# Dry-run (default) — prints report, no DB writes
python normalize/normalize_place_names.py

# Apply updates
python normalize/normalize_place_names.py --apply
```

Next, give every origin country the name its map label uses, so each country is
one entry in the Places list ("People's Republic of China" and "china" → `China`,
"Palestinian Territories" → `Palestine`, "Ivory Coast" → `Côte d'Ivoire`). It reads
the labels' `keys` from `frontend/public/country-labels.geojson`, also renames a
`place_name_normalized` that names the row's own country, and clears a `city_en`
that only copies a raw country name ("Jordanien") so the English label shows.
Each changed row gets a `[country-name]` note with the old value:

```bash
python normalize/normalize_country_names.py            # dry run: changes + Places count, rolled back
python normalize/normalize_country_names.py --apply
```

Then fill the rows it left `NULL`, so spelling variants of one place group
together on the map and in the MCP server (`"Olympia, Greece"` and `"Olympia"`
→ `Olympia`). Run it **after** `normalize_place_names.py`, which only processes
rows whose `place_name_normalized` is still `NULL`:

```bash
python normalize/fill_place_name_normalized.py            # dry run
python normalize/fill_place_name_normalized.py --apply    # then SELECT refresh_geospatial_views(); (a restart keeps the views)
```

Finally, check the result against the raw source and GeoNames:

```bash
python audit/audit_places.py report            # CSVs in reports/, no writes
python audit/audit_places.py apply --dry-run   # then: apply
```

It restores labels that name a different place than the raw `place_name`
(an old fuzzy pass turned "Lagos" into "Laos", "Borno" into "Borneo") and flags
coordinates outside the recorded country. Coordinates are only moved when the
raw name has exactly one GeoNames match in that country, and then only into
`manual_latitude`/`manual_longitude` — the original values are kept.
`normalize_place_names.py` no longer fuzzy-matches unless run with `--fuzzy`.

`fill_place_name_normalized.py` strips a trailing `", <country_en>"` from `city_en`, trims and collapses
whitespace, and keeps casing; the map view groups case-insensitively. Curated
values and `place_name` are never changed. The rules are shared with the MCP
server (`frontend/lib/mcp/origins.ts`) through
`frontend/lib/mcp/place-normalization-cases.json`; both sides test against it
(`python normalize/fill_place_name_normalized.py --self-test`, `pnpm test` in `frontend/`).

---

## Adding a new institution resolver

Each resolver follows the same pattern:

1. **Fetch** — paginate the institution's public API
2. **Map** — extract `title`, `place_name`, `object_date`, `image_url`, `source_url`
3. **Geocode** — resolve `place_name` → `(latitude, longitude)` via `postgis_geocoder`
4. **Insert** — bulk-upsert into `museum_objects` using `psycopg2.extras.execute_values`

Copy an existing resolver (e.g. `sources/scrape_met_api.py`) and adapt the API client and field mapping. The DB schema and geocoding helpers are shared — you only need to write the API-specific fetch and transform logic.

Open an issue to discuss the institution before submitting a PR.
