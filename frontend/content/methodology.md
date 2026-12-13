# Methodology

How Ex Situ reads origin places and puts them on the map. The scripts are in the [open repository](https://github.com/hburakyel/ex-situ).

## 1. Reading the records

- We read open data, catalog exports and public collection pages. Some records come through Europeana or museum-digital. The [Collections](/collections) page names each route.
- “Ex situ” means the holding institution differs from the documented origin. It says nothing about how the artifact got there.
- “Origin” is the place the institution recorded: where the artifact was found, made or used. We read one field per source and do not reinterpret it.
- The inventory number, the source link and the place name as written stay with every record.

{{origins}}

## 2. Finding places on the map

- Place names are matched with known spellings and the GeoNames gazetteer. We do not guess: ambiguous places are flagged.
- Places carry their present-day names, with an earlier name of the place after it: Al-Shirqat (Assur). Names given by colonial administrations are not shown.
- A historical unit that spans several countries appears under each of them. A region such as Polynesia is one point of its own. Regions are named by geography: “Near East” appears as Southwest Asia and North Africa.
- “?” means the institution’s attribution is uncertain. A record with several possible origins appears under each and counts once in totals.
- Where a stored point contradicts its source, we remove the point and the artifact stays unlocated. Some of these decisions are a desk review, not a check with the institution.

Every point carries one of these precisions.

{{precision}}

## 3. Country labels

We draw country labels from Natural Earth and follow one rule for every country: the usage of the United Nations and the International Court of Justice.

- UN member states and the State of Palestine (General Assembly resolution 67/19) are labelled as countries.
- Territories are labelled as UN bodies describe them: Western Sahara as one territory, the Chagos Archipelago under that name (ICJ, 2019), no separate label for Northern Cyprus (Security Council resolution 541).
- Kashmir is recorded as Kashmir: the Security Council left its status to be settled (resolution 47, 1948).
- Other contested borders follow Natural Earth.

Countries are not shaded by number of artifacts: today’s borders often differ from those of the time an artifact was made.

## 4. Dates and acquisition year

- Dates are the institution’s, at the precision it gives. Undated artifacts stay visible.
- Acquisition year is the year an artifact entered the holding institution. Not every source states it.

## 5. Gaps and limits {#limits}

- Records often have ambiguous places, broad regions or no date. We do not invent precision.
- The index is a snapshot. The institution’s current record may differ.
- Arcs and counts are for exploring. They are not proof of ownership or provenance research.
- We leave out makers, collectors, donors, titles, descriptions and categories of our own. The source link leads to the institution’s record.
- Images load from the institution’s server with its credit. Works still in copyright show only the inventory number.

## 6. Corrections

Use “Send feedback” on an artifact page, or write to [contact@exsitu.org](mailto:contact@exsitu.org) with the inventory number, the institution and what is wrong. We check against the institution’s own record.

## 7. Linked Art and CIDOC-CRM {#linked-art}

The linked-data API uses Linked Art, which builds on CIDOC-CRM. Wikidata and GeoNames identifiers are added where a match is held, from a desk review.

{{linked-art}}

> The link from origin to institution is a Move between two places, with no date, route, actor or reason, because source fields mix places of making, finding and use. See the [API page](/developers).
