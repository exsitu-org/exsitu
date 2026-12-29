# Methodology

exsitu is an index, not a hoster. Every artifact links back to its source institution — nothing is duplicated as an authority in itself.

## Geolocated hyperlinks

An arc is a link with coordinates: from a place to an institution, and back to the source record.

## What "place" means

Where an object was found, made or used. Museums don't always distinguish these, and neither do we. Where a source is ambiguous, we keep the ambiguity.

## Taxonomy

No classification of our own. Categories and labels, where shown, are the institution's.

## What "ex situ" means

The holding institution differs from the documented origin. No claim is made about how the object got there, or about legality or intent.

## Scope

Institutions with open, programmatic access to their collections, currently mostly in Europe and North America. A thin connection usually means missing open data, not a small history.

## Dates

Object dates come from source institutions, shown at whatever precision they provide — exact year, range, century, or unknown. Undated objects remain visible; date filters never hide them silently.

"Acquisition year" is the year an object entered the holding institution, as a year only; how it got there (purchase, gift, collecting) is on the institution's own page. Sources: the V&A, the Met (`accessionYear`) and the Art Institute of Chicago (`fiscal_year`, used only where the accession number gives the same calendar year) state it in their records; for the Rijksmuseum and the Etnografiska museet / Världskulturmuseet it is the year in the object number ("NG-1994-65": acquired 1994; "1907.57.0012": collection registered in 1907, for the oldest collections by a predecessor institution); the Weltmuseum Wien gives it as the entry date on its object pages. Other collections have no such year in their open data yet.

## Geocoding

Place names are resolved through a table of known variants and a gazetteer. Fuzzy matching is off by default, because it produced false matches (Lagos → Laos, Delphi → Delhi). Ambiguous places are flagged, not guessed.

## Origin checks

Each origin is checked against its own source record and the GeoNames gazetteer (`etl/audit/audit_data_quality.py`). Where the stored point contradicts the source — a record naming "Peru, North Coast" placed in Canada, "Gallipoli, Turkey" placed at Gallipoli in Italy — the point is removed and the record is flagged for review; the artifact stays in the index as unlocated rather than shown in the wrong place. Origins without a point are placed where their place can be found without guessing: as a country, as a site the map already has, or in GeoNames, within the countries the record itself points to (`etl/normalize/place_unlocated.py`). Where the source names a country and the point lies in it, that country is recorded. A region that spans several present-day countries ("Middle East", "Polynesia", "Caucasus") is drawn at one point for the region, from GeoNames or Wikidata, shared by every collection that names it and listed as a place of its own rather than under any country (`etl/normalize/region_points.py`). Regions are named by geography rather than by their position as seen from Europe: the records' "Middle East" and "Near East" are shown as Southwest Asia and North Africa (SWANA), and "Levant" as Eastern Mediterranean. Continents get GeoNames' continent point, and an empire its Wikidata point or, without one, its longest-held capital. A record that names two or more places as its possible origin ("Egypt or Syria") is drawn on the arc from each of them, at the point each place has on its own, and keeps its own label; it counts once in every total that spans places (`etl/normalize/split_origin_places.py`). Exceptions are checked by hand and listed in `etl/normalize/normalize_origin_points.py`.

## Place names

Places are labelled with their present-day names; the name in the source record is kept with the record. Historical, colonial and imperial names of places that exist today give way to the name in use now — Chennai for Madras, Jakarta for Batavia, Bergama for Pergamon, Haida Gwaii for the Queen Charlotte Islands — matched together with the country, so a Madras in Oregon is left alone. The present-day name is the one in official use, applied the same way everywhere, including where a renaming is itself debated (Prayagraj for Allahabad, 2018). An older name of the place itself is shown after the present-day one (Cairo (Fustat), Al-Shirqat (Assur)); a name or spelling given by a colonial administration is not shown (Madras, Batavia, Léopoldville). Historical units that span several present-day countries are labelled with those countries and drawn on the arc from each: German East Africa as Tanzania, Rwanda, or Burundi; Rhodesia as Zimbabwe or Zambia. The list is in `etl/normalize/normalize_present_day_names.py`.

## Where places come from

"Origin" is whatever the holding institution's own record gives as a place. exsitu reads one field per source and does not reinterpret it; where a record says the place is a findspot, a place of use or an uncertain attribution, that is kept as stated.

| Source | Field read as origin |
|---|---|
| Staatliche Museen zu Berlin (museum-digital) | Place of the record's "Gefunden" (found) event; if there is none, of its "Hergestellt" (made) or "Gemalt" (painted) event. Collected, recorded, owned and similar events are never used. Whether the place is a findspot is stored with the record. |
| The Metropolitan Museum of Art | The record's city, state, county, country, region and subregion fields. |
| Art Institute of Chicago | `place_of_origin`. |
| Victoria and Albert Museum | `_primaryPlace`. Where that is a country and the record's `placesOfOrigin` also names exactly one place inside that country with the same association ("Palestine (made)" and "Bethlehem (made)"), that place. |
| Rijksmuseum | `dcterms:spatial`, the place of production. Depicted places (`dc:subject`) are not used. |
| Weltmuseum Wien | The object page's "Geography", the place of production, from continent down to place. Its last level is used where it names exactly one town, island, site or first/second-level region in that country (GeoNames); otherwise the country. |
| The Cleveland Museum of Art | The findspot, else the place in the culture field. For photographs by European photographers, the place named in the title. |
| Penn Museum | The place name field, read from the most precise place up. Where that place is not found, the wider region or the country. |
| Musée du quai Branly – Jacques Chirac | The place in the catalogue record, the most precise name first. Records only, without images. |
| Swedish National Museums of World Culture (Carlotta) | The record page's findspot, else place of manufacture, origin or use; the place before the region. Otherwise the country. |
| Musée du Louvre | `placeOfDiscovery`; if there is none, `placeOfCreation`; else the record's indexed places (`index.place`). French names are given their English present-day names. |
| Other institutions, through Europeana | The provider's own `dcterms:spatial` and `dc:coverage`. Only where a provider gives none is Europeana's enrichment (`edmPlace`) used, and those records are marked as such. |

Swedish National Museums of World Culture records (Carlotta) name the role of each place — origin, made, findspot, used, acquired from. Europeana's `dcterms:spatial` merges these roles into one list.

## Country labels

Country names on the map follow one rule for every country: the usage of the United Nations and the International Court of Justice. The basemap's own labels come from OpenStreetMap and treat neighbouring countries differently by zoom level, so exsitu draws country labels itself, from Natural Earth v5.1.2 (public domain), in the basemap's style.

- UN member states and the observer State of Palestine (General Assembly resolution 67/19) are labelled as countries. Natural Earth labels Palestine and Western Sahara later than their neighbours; here they appear from the same zoom as Israel and Morocco, and stay in view where labels would overlap.
- Territories are labelled as UN bodies describe them: Western Sahara as one territory (a UN Non-Self-Governing Territory); the Chagos Archipelago under that name (ICJ advisory opinion, 2019; General Assembly resolution 73/295); no separate label for Northern Cyprus (Security Council resolution 541).
- Countries carry their common English names; where a country has asked to be called by its own name, that name is used: Côte d'Ivoire, Timor-Leste, Cabo Verde, Czechia, Falkland Islands (Malvinas) as the UN writes it.
- Kashmir, the former princely state of Jammu and Kashmir, whose status the Security Council left to be settled (resolution 47, 1948), is recorded as Kashmir, not as India, Pakistan or China, the states that administer its parts. Its outline is Natural Earth's disputed areas (`etl/normalize/un_territories.json`); its map labels follow Natural Earth.
- Other contested borders (Kosovo, Taiwan, Somaliland) follow Natural Earth. The basemap's border lines are OpenStreetMap's and are not redrawn.

Below the world view, the start of each arc is named as the source record gives it. Countries are not shaded by number of artifacts: records name a place, and present-day borders often differ from those of the time an object was made, so shading by country would suggest a continuity the records don't state. Origins that name a region ("Africa", "Middle East") or a place drawn inside another country (Guadeloupe) are matched to no country rather than to a larger area. The labels are rebuilt by `map/build_country_labels.py`.

## Titles

Not shown: historical records sometimes carry outdated or offensive language. The source link leads to the institution's record.

## Dependent on open data

The index is a snapshot at the time of indexing. A museum's current record may differ.

## Reporting issues

Found something wrong or outdated? Use "Send feedback" on an artifact page, or write to contact@exsitu.org (Contact under About).
