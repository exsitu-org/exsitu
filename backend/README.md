# exsitu — Backend

Strapi v4 application on PostgreSQL/PostGIS. It stores the indexed museum-object records, resolves origin places and serves the public API used by the frontend.

## Contents

| Path | Purpose |
|------|---------|
| `src/api/museum-object` | Object records, geospatial aggregation (arcs), date and era handling |
| `src/api/place` | Origin places and their normalised names |
| `src/api/linked-data` | Wikidata alignment of places and institutions |
| `src/api/geocode`, `src/api/stats`, `src/api/webhook` | Geocoding, collection statistics, revalidation hook |
| `database/migrations` | Numbered SQL migrations (PostGIS geometry, normalisation, indexes) |
| `scripts` | Import, publishing and materialised-view maintenance (see [docs/ETL.md](../docs/ETL.md)) |
| `tests` | Node test runner suites |

## Commands

```bash
npm run develop       # development, with auto-reload
npm run start         # production
npm run build         # build the admin panel
npm run setup-postgis # enable PostGIS and create the geometry columns
npm test              # node --test "tests/*.test.js"
```

Configuration is read from `backend/.env`; copy `.env.example` and fill in the database credentials and secret keys. Never commit `.env`.

## Further documentation

- [API reference](../docs/API.md)
- [ETL pipeline](../docs/ETL.md)
- [Methodology](../METHODOLOGY.md)
- [Strapi documentation](https://docs.strapi.io)
