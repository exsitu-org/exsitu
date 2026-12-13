# An open index mapping places and collections.

Millions of artifacts are dispersed across museums, archives and repositories worldwide. Ex Situ makes it easier to trace where they come from, explore how collections are distributed, and link each artifact back to its place of origin. The index has **400,142 artifacts** from **63 institutions** (9 December 2026).

{{buttons}}

## How it works

Ex Situ connects places of origin with the institutions that hold their artifacts today. We read the public records of institutions, find the origin place on the map and give it its present-day name.

Each record is an arc from the origin place to the holding institution, with the institution’s inventory number. Rather than copying catalogs, Ex Situ is a lightweight spatial index built on open standards such as Linked Art and Linked Places. Every record links directly back to its source institution.

## Why we built it

Cultural heritage data is rich, but rarely easy to see all at once. Each institution keeps its records in its own database, so the records for one place are spread over many of them.

Many collections were built under colonial rule and through colonial trade. The place names in the records are often the ones a collector or an administration used. A record that says “Assur” does not say the site is today Al-Shirqat, in Iraq. A search for Iraq in another database will not find it. To see what is held from one place, you need to know its old names and search every institution one by one.

Ex Situ reads those records into one index. Each place gets its present-day name, with the earlier name after it: Al-Shirqat (Assur). Each artifact links back to the institution’s page. You do not need catalog terms or research jargon to use it. We make it for people working on restitution and reparation, and for researchers, teachers and anyone curious about a place. The index does not say whether an artifact should move.

## What we do not do

- We do not claim legal or provenance authority. Ex Situ shows what institutions have recorded. It does not check authenticity, decide legal title or replace provenance research.
- We do not host images or copy records. Every artifact links to the institution’s own page.
- We do not profile visitors. Page views and a few events are counted with self-hosted Umami: no cookies, no IP addresses, no personal data. [Details](https://github.com/hburakyel/ex-situ/blob/main/docs/ANALYTICS.md).
- We do not cover every institution. A thin area on the map usually means open data is missing.

> The rules for places, precision and names are on the [methodology](/methodology) page. The institutions are on the [collections](/collections) page.

## Long-term vision

Our long-term goal is for Ex Situ to become a reliable, open spatial reference layer for cultural heritage and provenance discovery—connecting more collections, improving place and timeline resolution, and supporting deeper research workflows across museums, libraries, and digital humanities projects.

Over time, we aim to make it effortless to compare collections side by side, spot gaps in location data, and build tools on top of open heritage geography.

## API

The index is open to query. A REST API, an MCP server and Linked Art give direct access to places, artifacts and institutions, for researchers, developers and institutions. Start with the [API documentation](/developers).
