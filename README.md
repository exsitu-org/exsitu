# exsitu

**An open-source geospatial infrastructure that transforms institutional hyperlinks into a unified spatial index of cultural heritage provenance.**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-15-black)](https://nextjs.org)
[![Strapi](https://img.shields.io/badge/Strapi-4-2E7EEA)](https://strapi.io)
[![PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791)](https://postgis.net)

![exsitu — artifacts held by The Metropolitan Museum of Art, each linking to the museum's own record](docs/screenshot-2026-12.jpg)

→ [exsitu.org](https://exsitu.org)

---

**Status:** Actively developed. Started as an MA thesis in 2022, now indexing 916,000+ artifacts from 276 collections (18 indexed directly, 168 via Joconde, 51 via Europeana, 39 via vHMML), 806,000+ of them on the map (1 January 2027).

---

Museums across Europe and North America hold hundreds of thousands of artifacts whose provenance — where they came from, under what circumstances — remains buried in institutional databases, invisible to researchers and the public.

exsitu makes this visible: not by duplicating institutional data, but by indexing the relationships between origin sites and destination collections as a spatial commons — connective tissue between archives that were never designed to speak to each other.

---

## How It Works

exsitu is a Relational Spatial Index — an indexer, not a hoster. Images are never duplicated; every artifact's image links directly to its source institution. Structured metadata (place, date, institution, inventory number) is indexed locally to power search and mapping, but always routes back to the institution's own record for full details.

| Concept | Description |
|---------|-------------|
| **Artifact** | Artifact record with resolved origin coordinates |
| **Arc** | Directional provenance connection: origin site → destination institution |
| **Resolver** | ETL pipeline that ingests and geolocates collection data |

The map renders arcs at three zoom levels:

| Zoom | View | Arc Logic |
|------|------|-----------|
| 0–4 | Global | Territory → Institution |
| 5–9 | Regional | City/Site → Institution |
| 10+ | Artifact | Precise coordinates |

**Places.** Origins carry their present-day names; colonial names are not shown. A region that spans several present-day countries is a place of its own, named by geography rather than as seen from Europe (Southwest Asia and North Africa, not "Middle East"). Countries follow UN usage, so Palestine and Kashmir are places of their own. A record that names two possible origins ("Egypt or Syria") appears on the arc from each, and counts once. Places are found from the record's own context and never guessed. The rules and their sources are in [METHODOLOGY.md](METHODOLOGY.md).

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 15, React 19, TypeScript, Deck.gl, MapLibre GL JS |
| Styling | Plain CSS (`components/minimal/minimal.css`), Tailwind CSS, Arial |
| Backend | Strapi v4, Node.js |
| Database | PostgreSQL 16 + PostGIS |
| Maps | Protomaps (PMTiles) |
| ETL | Python — geocoding, normalization (fuzzy matching opt-in) |
| Hosting | Hetzner (self-hosted) |

---

## API

```
GET https://exsitu.org/api/museum-objects/geospatial
```

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `zoom` | integer | ✅ | Zoom level (0–20) |
| `minLon` | float | zoom ≥ 5 | Bounding box min longitude |
| `minLat` | float | zoom ≥ 5 | Bounding box min latitude |
| `maxLon` | float | zoom ≥ 5 | Bounding box max longitude |
| `maxLat` | float | zoom ≥ 5 | Bounding box max latitude |
| `institution` | string | — | Filter by institution name(s), comma-separated |
| `country` | string | — | Filter by origin territory |
| `city` | string | — | Filter by origin city |

Example — all Egyptian artifacts in the Antikensammlung:
```
GET https://exsitu.org/api/museum-objects/geospatial?zoom=4&country=Egypt&institution=Antikensammlung
```

Example response:
```json
{
  "zoom": 4,
  "filters": { "institution": "Antikensammlung", "country": "Egypt" },
  "type": "clusters",
  "data": [{
    "place_name": "Faiyum",
    "country": "Egypt",
    "latitude": 29.34,
    "longitude": 30.64,
    "institution_name": "Antikensammlung",
    "institution_latitude": 52.52,
    "institution_longitude": 13.40,
    "object_count": 21,
    "type": "arc"
  }]
}
```

---

## Quick Start

**Prerequisites:** Node.js 22, PostgreSQL 16+ with PostGIS, Python 3.10+

```bash
# 1 — Clone
git clone https://github.com/exsitu-org/exsitu.git
cd exsitu

# 2 — Configure
cp backend/.env.example backend/.env
# fill in database credentials and secret keys
# set NEXT_PUBLIC_API_BASE_URL in frontend/.env

# 3 — Database
psql -U postgres -c "CREATE USER exsitu WITH PASSWORD 'yourpassword';"
psql -U postgres -c "CREATE DATABASE exsitu_db OWNER exsitu;"
psql -U postgres -d exsitu_db -c "CREATE EXTENSION postgis;"
psql -U postgres -d exsitu_db -c "CREATE EXTENSION pg_trgm;"
psql -U exsitu -d exsitu_db -f backend/database/migrations/001_add_postgis_geometry.sql

# 4 — Backend
cd backend && npm install && npm run develop

# 5 — Frontend
cd frontend && pnpm install && pnpm dev
```

---

## Project Structure

```
exsitu/
├── frontend/               # Next.js app
│   ├── app/                # App Router pages + API proxy routes
│   ├── components/minimal/ # Feed, search panel, split map, group cards, accessibility
│   ├── content/            # Markdown for About, Methodology and the other info pages
│   ├── lib/                # API client, image URLs, exports, MCP server, Protomaps style
│   └── middleware.ts       # Old /map links → the feed with the map open
├── backend/                # Strapi + custom geospatial API
│   ├── src/api/museum-object/  # Controllers, services, routes
│   ├── database/migrations/    # PostGIS schema migrations
│   └── scripts/            # Data migration and admin scripts
├── map/                    # Basemap docs, country label build (see map/README.md)
└── etl/                    # Python ETL pipeline (see etl/README.md)
    ├── sources/            # One resolver/importer per institution
    ├── normalize/          # Place names, country names, points, geocoding
    ├── audit/              # Checks against the source records and GeoNames
    ├── wikidata/           # Wikidata/GeoNames matching for linked data
    └── fixes/              # One-off corrections, kept for the record
```

---

## ETL — Adding a Resolver

Each institution is ingested by a self-contained resolver in `etl/sources/`. The pattern is always the same:

1. **Fetch** — paginate the institution's public API
2. **Map** — extract `title`, `place_name`, `object_date`, `image_url`, `source_url`
3. **Geocode** — resolve `place_name` → `(latitude, longitude)` via the shared geocoding pipeline
4. **Insert** — bulk-upsert into `museum_objects`

To add a new institution, copy an existing resolver and adapt the API client and field mapping. Full setup instructions are in [etl/README.md](etl/README.md).

---

## Self-Hosting

Fully self-hostable. No proprietary cloud dependencies.

- Map tiles: Protomaps CDN or self-hosted PMTiles
- Geocoding: local Nominatim / PostGIS gazetteer
- No third-party analytics. Page views and a few events are counted with self-hosted Umami: no cookies, no IP addresses, no personal data ([docs/ANALYTICS.md](docs/ANALYTICS.md))
- Production: Nginx reverse proxy + Let's Encrypt SSL

---

## Contributing

Contributions welcome, particularly:

- New institution resolvers — see [etl/README.md](etl/README.md) for the pattern
- Geocoding improvements for historical place names
- Frontend performance optimizations
- Translations of non-English place name variants

Open an issue before submitting a pull request.

See [COLLECTIONS.md](COLLECTIONS.md) for the full collection roadmap.

---

## Attribution

- [Protomaps](https://protomaps.com) — PMTiles (BSD 2-Clause)
- [MapLibre GL JS](https://maplibre.org) — WebGL map rendering (BSD 2-Clause)
- [Deck.gl](https://deck.gl) — geospatial visualization (MIT)
- [OpenStreetMap contributors](https://openstreetmap.org) — base map data (ODbL 1.0)
- [Nominatim](https://nominatim.org) — geocoding
- [Natural Earth](https://naturalearthdata.com) — public domain geodata
- [GeoNames](https://www.geonames.org) — gazetteer for place and country matching (CC BY 4.0)
- [Joconde](https://pop.culture.gouv.fr) (Ministère de la Culture, Licence Ouverte 2.0) — catalogue data of 168 French museums; each record links to its page there and each image carries the credit given there
- [vHMML](https://www.vhmml.org) (Hill Museum & Manuscript Library, CC BY 4.0) — catalogue data of manuscripts in 39 libraries; vHMML's own images are not used; 193 records show the holding library's picture
- [Europeana](https://www.europeana.eu) — aggregator API used to find records of further European institutions; each record is credited to, and links to, its holding institution

**Institutional data sources:** Staatliche Museen zu Berlin (SMB-Digital), The Metropolitan Museum of Art (CC0), Victoria and Albert Museum, Art Institute of Chicago (CC0), Rijksmuseum (open data), The Walters Art Museum (CC0), The Cleveland Museum of Art (CC0), Penn Museum, Weltmuseum Wien, Smithsonian Institution (CC0), and others — see the map for the full, current list of indexed collections. Institutions reached via Europeana are listed in [COLLECTIONS.md](COLLECTIONS.md); their image credits show each image's own licence.

---

## Funding

- **HAB (Hessen-Abschlussförderung)**, 2022 — supported early research during the project's inception as an MA thesis.

---

## Acknowledgments

Thanks to Lea Steinkampf and A. Erdem Şentürk for their contributions to this project.

---

## License

Copyright © 2026 Hüseyin Burak Yel
[GNU Affero General Public License v3.0](LICENSE)

AGPL-3.0 applies to Ex Situ's code. Source data and images are subject to the terms of the institutions that hold them; each record page names its source. If you use Ex Situ or its data, please credit it: see [CITATION.cff](CITATION.cff).
