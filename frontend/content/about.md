# An open index mapping places and collections.

exsitu helps you search where artifacts in museum collections come from and who holds them today. The index has **651,005 artifacts** from **64 institutions** (14 December 2026).

{{buttons}}

## How it works

We read institutions’ public records, find each origin place on the map and give it its present-day name. Each record with a located origin is an arc from that place to the holding institution, with the inventory number and a link back to the institution’s page. It is built on open standards such as Linked Art and Linked Places.

## Why we built it

The records for one place are spread over many databases, often under names a collector or a colonial administration used. A search for Iraq will not find a record that only says “Assur”. exsitu brings these records into one index, as Al-Shirqat (Assur). It is for people working on restitution and reparation, researchers, teachers and anyone curious about a place. It does not say whether an artifact should move.

## What we do not do

- We do not claim legal or provenance authority. We show what institutions have recorded.
- We do not host images. We keep a few fields of each record and link to the rest.
- We do not profile visitors. Page views and a few events are counted with self-hosted Umami: no cookies, no IP addresses, no personal data. [Details](https://github.com/exsitu-org/exsitu/blob/main/docs/ANALYTICS.md).
- We do not cover every institution. A thin area on the map usually means open data is missing.

> Read the [methodology](/methodology) or see the [collections](/collections).

## API

A REST API, an MCP server and Linked Art give direct access to places, artifacts and institutions. Start with the [API documentation](/developers).
