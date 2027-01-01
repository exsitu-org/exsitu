# exsitu public API (read-only reference)

Base URL: `https://exsitu.org/api` (production) · `http://localhost:1337/api` (local Strapi).

`https://exsitu.app/api` keeps answering with identical behaviour (the MCP endpoint `/api/proxy/mcp` too), so existing clients and connector configs need no change; new clients should use exsitu.org. See [DOMAIN-MIGRATION.md](DOMAIN-MIGRATION.md).
All endpoints below are public `GET`s — no auth. Responses are JSON.

Filter values are exact strings as stored, e.g. `country=Egypt`, `institution=Antikensammlung`,
`institution=Ethnologisches Museum` (URL-encode spaces). Dates are integer years, negative for BCE.

## Common filters

| Param | Meaning |
|---|---|
| `country` | Origin country (English name, e.g. `Egypt`, `Turkey`) |
| `institution` | Holding museum (e.g. `Antikensammlung`, `The Metropolitan Museum of Art`) |
| `city` | Origin city |
| `dateStart`, `dateEnd` | Object date range (years, negative = BCE) |
| `undated=true` | Only objects without an object date |
| `acqDateStart`, `acqDateEnd`, `acqUndated=true` | Same, for acquisition date |
| `images` | What the record's picture may be used for, comma-separated: `open` (CC0, public domain, CC BY, CC BY-SA), `nc` (non-commercial Creative Commons), `museum` (the museum's own terms, or no licence stored), `none` (no picture). Left out: all four. The counts follow it |
| `onlyWithImages=true` | Short for `images=open,nc,museum` |

## Endpoints

### `GET /museum-objects/geospatial`
Map arcs/clusters: where objects came from → which museum holds them.
Params: `zoom` (1–18; lower = coarser, country-level), `minLon,minLat,maxLon,maxLat` (bbox),
`country`, `institution`, `city`, `q` (only the records a search finds, as in `by-country`), date filters. With `country` and no bbox the list is complete: sites
without a point are in it with `latitude` and `longitude` null.
Returns `{zoom, bbox, filters, type, data: [...]}`; each item:
`place_name, country, latitude, longitude, institution_name, institution_latitude, institution_longitude, object_count, sample_img_url, type ("arc"), cluster_id`.

```
/museum-objects/geospatial?zoom=4&country=Egypt&institution=Antikensammlung
```

### `GET /museum-objects/by-country`
Paged object list. Params: `country`, `institution` or `q` (one is required), `site`, `page`, `pageSize`,
`unplaced=sites|spots` (only records that name no site, or no precise place; with a year, a period or `undated` it needs none of the three),
date filters. `q` searches like `/museum-objects/search` (inventory number, place, museum, title; at least 2 characters),
without its limit of 20.
Returns `{data: [{id, attributes}], meta: {pagination: {page, pageSize, pageCount, total}}}` —
`meta.pagination.total` is the object count for the filter.

### `GET /museum-objects/date-buckets`
Time histograms. Params: `country`, `institution`, `city`, `precise` (a precise place inside `city`).
Returns `objectDateBuckets` / `acquisitionBuckets` (`[{id, label, count}]`),
`objectDateExactCount`, `acquisitionExactCount`, `objectDateSpans` (`[{earliest, latest, count}]`).

### `GET /museum-objects/date-buckets/decades`
Decade-level buckets. Params: `century`, `country`, `institution`, `city`.

### `GET /museum-objects/resolver-stats`
Dataset-wide totals and per-museum data quality: `totals {totalObjects, totalGeocoded, totalInstitutions, totalCountries, globalAvgConfidence}`
and `institutions[] {name, addedAt, sourceSite, imageCredits, totalObjects, geocodedCount, resolvedPct, avgConfidence, geocodingStatus, reviewStatus, distinctCountries, …}`.
Best single call for "how many objects / museums / countries".

### `GET /museum-objects/resolver-stats/:institution`
Same detail for one museum.

### `GET /museum-objects/quality-stats`
Data-quality summary.

### `GET /museum-objects/suggest`
Place autocomplete. Params: `q`, `limit`. Returns `data: [{place_name, country_en, city_en, latitude, longitude, object_count}]`.

### `GET /museum-objects/search`
Objects by inventory number (exact, normalized like `by-inventory`, or as a prefix) or by words in the
place/museum fields or the record's title; every word must match. Unlocated objects are included. Titles
are searched but never returned.
Params: `q` (min 2 chars), `limit` (max 20). Returns `data: [{id, inventory_number, institution_name,
institution_place, place_name, city_en, country_en, img_url, source_link, object_date, acquisition_year,
located, match}]` (`match`: `inventory_number`, `title` or `text`). Indexed by migration 017 and, for titles,
`idx_museum_objects_title_trgm` (`backend/src/index.js`).

### `GET /museum-objects/lookup`
Objects at a named place. Params: `place_name` (required), `institution`.
Returns `{total, sample: [{id, title, place_name, institution_name, city_en, country_en, latitude, longitude, geocoding_notes}]}`.

### `GET /museum-objects/synonyms`
Place-name alias → canonical mappings.

### `GET /museum-objects`
Strapi default list with full-text search (`object_date` is the public date, `maker` who made it in the museum's words, and `source_read_at` the day the record was last
read at the institution, `YYYY-MM-DD`; each may be null, as in `/:id`). Params: `_q`, `pagination[page]`, `pagination[pageSize]`,
`filters[latitude][$gte]` etc. Returns `{data, meta.pagination}`.

### `GET /stats`
Counts by country / city / institution. Note: currently reflects a 100-object sample
(`totalObjects: 100`), not the full dataset — use `resolver-stats` for real totals.

### `GET /museum-objects/by-inventory/:inventoryNo`
Single object by inventory number. Known issue (2026-10-04): returns a 500 for
`VII OA 0237.008`, an object that exists.

## Linked data (Linked Art, Linked Places GeoJSON)

Public `GET`s under `/api/linked-data`. One representation per URL; there is no content
negotiation and no `.json` suffix. Responses carry `Cache-Control: public, max-age=300`.
Identifiers are minted from one base URL (`backend/src/api/linked-data/lib/config.js`):
object `https://exsitu.org/object/{id}`, movement, place and institution-place records at their own API URL, collection `https://exsitu.org/collection/{slug}`,
place `https://exsitu.org/place/{country slug}` (a site inside it: `…/place/{country slug}#{site slug}`);
slugs are those of the site's pages (lower case, accents dropped, hyphens). `{id}` is the numeric
`museum-objects` id. Parameters are validated; a name containing a URL is refused (400).

### `GET /linked-data/objects/:id`
[Linked Art](https://linked.art) JSON-LD `HumanMadeObject` (`application/ld+json`). Fields: `id`,
`_label` (institution and inventory number; titles are not public), `identified_by` (inventory
number, AAT 300312355), `current_owner` (`Group`), `current_location` (a `Place` reference to
the institution's place record, see `institution-places`), `referred_to_by` (a note naming the origin
in the institution's record) and `subject_of` → the institution's own catalogue page (`source_link`).
The response has a `Link: <…/movements/{id}>; rel="related"` header when the record has a movement.
Nothing else is emitted: no object type, makers, donors or dates. The holding institution's `Group` carries an
`equivalent` Wikidata entity where a match is held (see "Wikidata and GeoNames identifiers" below).

The origin is **not** written as `encountered_by` or `produced_by`: the origin field of the source
records mixes places of making, finding and use, and Linked Art reserves `Encounter` for a
discovery. The origin → institution link is a `Move` (next route).

### `GET /linked-data/movements/:id`
The object's origin → holding institution link as a Linked Art **Provenance Activity**
(`classified_as` AAT 300055863) with one `Move` per named origin
([model](https://linked.art/model/provenance/movement/)): `moved` the object, `moved_from` the
origin place, `moved_to` the institution's place. It states those two places only: no date, route,
actor or reason, and a note says so. A record naming several origins ("Egypt or Syria") gets one
`Move` per origin; none is asserted over the others. Each `Move` carries a note with the origin's
point precision. `moved_from` and `moved_to` are references (`id`, `type`, `_label`), as the Linked Art
schema requires; the points are in the two place records below. 404 when the object has no origin
with a country or no institution.

### `GET /linked-data/place-records?country=&site=`
A Linked Art `Place` for an origin place: the country (no `site`) or a site inside it. `defined_by` is
the WKT `POINT (lon lat)` the map draws (`COALESCE(manual, geocoded)`), `referred_to_by` states the point
precision and how many objects name the place, `part_of` points to the country record for a site.
The record's `id` is its own URL. The same place as Linked Places GeoJSON is `/linked-data/places`.

### `GET /linked-data/institution-places?institution=`
A Linked Art `Place` for where a holding institution is (its point only). It carries an `equivalent` for the institution's Wikidata item where a match is held.

#### Wikidata and GeoNames identifiers

Place records, institution-place records and the object's `current_owner` carry `equivalent` references
(`http://www.wikidata.org/entity/Q…`, and `https://sws.geonames.org/<id>/` for a place where a GeoNames id
is known) **only** where the curated store `backend/src/api/linked-data/lib/wikidata-ids.json` holds a match.
The Linked Places GeoJSON (`/linked-data/places`, `/linked-data/collections`) adds `links` to the place and
institution features: `{"type": "closeMatch", "identifier": "wd:Q…"}` (and `gn:<id>`). Move references stay
`id`/`type`/`_label` only.

The matches are desk review: made by the scripts `etl/wikidata/match_wikidata*.py`
(exact label or alias equality, country and coordinate checks, no fuzzy matching) and written by
`etl/wikidata/export_wikidata_ids.py`. They are not verified by the institutions or by the Wikidata community. Every store
entry names its method and confidence (`accepted`, `accepted-desk-review`, `owner-decided-desk-review`). A top-level place (`country`) is a place of
any geographic class, not necessarily a state: "Central Asia" or "Polynesia" are matched to a region item, not to a
country. A place or institution without an entry carries no identifier.

The store holds 9,240 of 14,190 sites (January 2027), which cover 90% of the records that name a site. The method of a site entry says
how it was matched: by the name of its GeoNames entry (`geonames-name`), by its Wikidata label (`wikidata-label`), or by one of the general rules
of `match_wikidata_sites_phase_c.py` (`rules:…`). In a desk review of a random sample of 200, 1 was wrong and 5 were unsure
(0.5%, 95% interval 0.1% to 2.8%; 3.0% with the unsure ones); these six were taken out. Ambiguous sites are left without an
identifier rather than guessed. Where Wikidata files a place under another country, exsitu's country stays as it is.

Point precision values: `country` (country centre point, a country or a region the source files as one; not a site), `named_place`, `precise_place`, `cultural_area`, `archaeological_micro_location`, `none`.
Rows with `review_status = rejected` or `origin_type = invalid` have no point; a
`geocoding_status` other than `ok` and a `review_status` of `verified`/`pending` are stated in the note.

```
GET /api/linked-data/movements/42
{"@context":"https://linked.art/ns/v1/linked-art.json",
 "id":"https://exsitu.org/api/linked-data/movements/42","type":"Activity",
 "_label":"Movement of Vorderasiatisches Museum, VA 1234",
 "classified_as":[{"id":"http://vocab.getty.edu/aat/300055863","type":"Type","_label":"Provenance Activity"}],
 "part":[{"type":"Move",
   "moved":[{"id":"https://exsitu.org/object/42","type":"HumanMadeObject","_label":"Vorderasiatisches Museum, VA 1234"}],
   "moved_from":{"id":"https://exsitu.org/api/linked-data/place-records?country=Iraq&site=Assur","type":"Place","_label":"Assur"},
   "moved_to":{"id":"https://exsitu.org/api/linked-data/institution-places?institution=Vorderasiatisches%20Museum","type":"Place","_label":"Vorderasiatisches Museum"}}]}

GET /api/linked-data/place-records?country=Iraq&site=Assur
{"@context":"https://linked.art/ns/v1/linked-art.json","id":"https://exsitu.org/api/linked-data/place-records?country=Iraq&site=Assur",
 "type":"Place","_label":"Assur","defined_by":"POINT (43.26 35.458)", …}
```
(Abridged: the `referred_to_by` notes and `classified_as` entries are left out above.) The object,
movement and place records validate against the Linked Art 1.0 JSON schemas
(`linked.art/api/1.0/schema/`).

### `GET /linked-data/object-ids`

Published object ids in id order, for sitemaps and harvesters: `{ "total": n, "offset": n, "ids": [..] }`.
Parameters: `offset` (default 0), `limit` (1 to 50000, default 10000).

```
GET /api/linked-data/object-ids?offset=0&limit=3
```

### `GET /linked-data/places`
[Linked Places Format](https://github.com/LinkedPasts/linked-places-format) GeoJSON
`FeatureCollection` (`application/geo+json`) for one origin place. Params: `country` (required,
exact, case-insensitive), `site` (the map's Sites-list name; omitted = the country itself),
`page`, `pageSize` (1–100, default 50). First feature: the place (`properties`: `title`, `country`,
`point_precision`, `object_count`, `located_object_count`, `institution_count`,
`review_status_counts`; `names` with former names; the most common point of its objects).
Further features: holding institutions, largest first (`properties.object_count`), paged;
`pagination` gives `page, pageSize, pageCount, total`. 404 when nothing matches.

```
GET /api/linked-data/places?country=Iraq&site=Al-Shirqat
```

### `GET /linked-data/collections`
`FeatureCollection` for one holding institution. Params: `institution` (required, exact,
case-insensitive), `page`, `pageSize` (1–500, default 100). First feature: the institution
(`object_count`, `located_object_count`, `origin_place_count`); then origin places largest first,
each with `object_count` and `point_precision` (`country` / `named_place`), paged. It reads the
map's own per-site table, so only origins with a point are listed. A place of unknown country has
no `@id`. `site` is the label the map's Sites list shows (present-day name, e.g. `Al-Shirqat`, not `Assur`).

```
GET /api/linked-data/collections?institution=Vorderasiatisches%20Museum&pageSize=50
```

## Not for querying

These change data or need auth — never call them to answer a question:
`PATCH /museum-objects/:id/correct`, `PUT /museum-objects/refresh-views`, `PUT /museum-objects/bulk-geocode`,
`GET /museum-objects/pending-corrections`, `/webhook/*`.

`refresh-views` and `bulk-geocode` require a Strapi admin-panel JWT
(`backend/src/policies/is-admin-user.js`); they're called from the admin GeoCorrection page.
