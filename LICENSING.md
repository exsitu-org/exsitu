# Licensing

Ex Situ is made of four kinds of material. Each has its own terms.

| What | Licence | Applies to |
|---|---|---|
| Source code | [AGPL-3.0](LICENSE) | Everything under `frontend/`, `backend/`, `etl/`, `map/`, `scripts/` |
| Written content | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | The About and Methodology pages (`frontend/content/`), `METHODOLOGY.md`, `COLLECTIONS.md` and `docs/` |
| Ex Situ's own data | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | What Ex Situ adds to museum records: matched and corrected origin places and points, region points, Wikidata and GeoNames identifiers, and the totals and coverage figures built from them |
| Museum records and images | Each source's own terms | Titles, inventory numbers, dates, descriptions and pictures as the holding institution published them |

## How to credit Ex Situ

Name the project and link to it:

> Ex Situ, https://exsitu.org (data: ODbL 1.0). Museum records belong to the holding institutions.

In academic work, use [CITATION.cff](CITATION.cff). For the data, name the date you retrieved it.

## What is and is not covered

- The data licence covers Ex Situ's own contribution only. It does not relicense anything a museum published. Where a record or picture comes from a museum, its own licence applies; the image credit on each record page states it.
- Pictures are never covered by the Ex Situ licences.
- The origin points are derived in part from OpenStreetMap (via Nominatim, ODbL) and GeoNames (CC BY 4.0). Those sources keep their own attribution.
- ODbL asks that anyone who publishes a database built from this data shares it under the same licence and credits Ex Situ.

## Status

This split is a proposal by the maintainer and is not yet in force. Before it is, these need a check against the sources' own published terms: SMB-Digital, the Victoria and Albert Museum, Weltmuseum Wien, the Louvre and the records reached through Europeana. The full licence texts (ODbL 1.0, CC BY 4.0) are to be added as `LICENSE-DATA` and `LICENSE-CONTENT`.
