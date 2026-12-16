# EN, DE and TR review

## Translation review

- Compared all 255 messages per locale with EN, including rich-text tags, arguments and plural branches. About and Methodology retain the EN content slots, anchors and link targets. DE uses **Sie**, **Herkunft**, **Institution**, **Datensatz**, **Objekt**, **Genauigkeit** and **Inventarnummer**. TR uses **köken**, **kurum**, **kayıt**, **eser**, **hassasiyet** and **envanter numarası**. The language switch uses EN / DE / TR with language and current-state attributes.
- About and Methodology use the branch’s English copy. The branch still contained the old country examples. All three Methodology pages now state the same UN/ICJ rule and point to the repository methodology. The 240 checked-in map labels have unique names and IDs. DE and TR currently use the same country-label file and canonical country strings as EN. The branch map has the legacy spelling “Turkey,” while the UN lists “Türkiye.” This naming decision belongs in the shared display layer. [UN member state entry](https://www.un.org/about-us/member-states/turkiye)
- **Checks.** `npx tsc --noEmit -p .` passed. `pnpm test` passed 132 tests, including message parity. Nine integration tests skipped because their default local MCP/backend endpoints were absent.

### Browser checks

Reused the worktree’s running `i18n-v2-liveapi` server on port 3700. Checked `/de` and `/tr` in Chromium at 1440 × 930 and 375 × 812 with live API data.

| Surface | Result |
|---|---|
| Buttons and bottom bar | “Über Ex Situ” wrapped at 375px. “Info” fits on one line. The sampled TR buttons and both languages’ record navigation buttons fit on one line. Next’s development badge overlaps the first phone control in screenshots. |
| Filters and chips | Tested Egypt, The Metropolitan Museum of Art and acquisition year 1900 together. The phone chips can flow onto the next row. The measured viewport width stayed at 375px in both languages. |
| Map tooltips | Checked the five zoom, fit, size and close control titles in both languages and sizes. Arc hover text comes from the source place label. MapLibre’s canvas accessibility label still reads “Map” when the canvas loads. |
| Record modal and page | Checked an Egypt record and the standalone record page in each language and size. Field labels and action buttons fit. Long museum credits wrap. Source URLs use ellipsis. Source date text such as “10th century” can still be English. |
| Collections | Stacked phone rows fit. Fixed source/licence sizing that depended on English label text. Longer licence cells wrap on desktop. |
| Language switch | DE ↔ TR kept the localized path, query and fragment on regular clicks at both sizes. The underlying anchor targets contain only the path, so opening the link in another tab loses the query and fragment. |

## String inventory and decisions

| Source | Decision |
|---|---|
| `frontend/messages/`, locale layout, `components/minimal/`, `entity-page.tsx` | Translate navigation, controls, search/filter labels, counts, empty/loading/error states, accessibility labels (including MapLibre defaults), tooltips, image/record fallbacks, rights boilerplate and related links. Format numbers with the active locale. Keep credit names, rights codes and inventory numbers. Review long chips and the phone bars. |
| `content/`, About/Methodology tokens, Collections and Developers pages | Translate the English source and UI prose. Keep institution names, licence IDs, standards, field names, URLs and examples of API parameter values. Collections’ generic licence wording is now in the catalogs. Translate future info copy when the English source lands. |
| `app/[locale]/error.tsx`, `not-found.tsx`, route loaders and proxy errors | Translate the user-facing interface, including status labels. Keep programmatic error codes and API payloads stable. |
| `page-meta.ts`, entity and record metadata, `map-title.ts`, `app/og/route.tsx` | Translate title/description templates, fallback “Artifact” and image alt text. Use approved display names for place arguments and preserve the wordmark, credit, rights and image composition. Pass a validated locale to the OG route and include it in the image cache key. Set OG locale metadata and test DE/TR font glyphs, line breaks and truncation. |
| `i18n/alternates.ts`, sitemap index and shards, `robots.ts` | Localise URL metadata. HTML already emits locale canonicals and en/de/tr plus x-default for applicable pages. The sitemap emits unprefixed URLs only. Add reciprocal alternates and list eligible canonical locale URLs, resharding within the 50,000-URL limit. Keep slugs, object IDs and API/linked-data addresses stable. |
| `object-export.ts`, list headings and export/share controls | Translate controls, progress and errors, and human-read Markdown headings, summaries, table headers and fallback labels. Keep CSV headers, JSON/GeoJSON keys, filenames used for exchange and record values stable. Use the same language as the page for the native share title and preserve its locale in the URL. |
| Record/share/cite actions, `lib/cite.ts`, `lib/correction-link.ts` | Translate the cite button, formats menu, copy confirmation and human-readable citation boilerplate. Preserve inventory numbers, permanent URLs, dates, source labels and BibTeX/CSL JSON schema and field names. Keep the structured feedback mail payload stable for triage. The Cite control on main needs keys after rebase. |
| REST, MCP tool descriptions/schema/results, Linked Art/Linked Places, repository API documentation | Keep English and preserve machine-facing names and values. The public Developers overview can retain its current translations. Align its statement about searching titles with the documented search behavior when the English source is updated. |
| Custom country labels, arc/group/record labels, search suggestions and institution locations | Localise through approved labels keyed by stable place identity. Keep raw `place_name`, `place_name_normalized`, URL/query values and geometry. Fall back to the existing English display label. Preserve historical names such as Assur. Basemap provider labels and attribution remain source data pending a separate typography and licence review. |
| Museum/institution names, titles, credits, and dates | Keep the institution’s supplied name and credit. Use an official translated museum name only with a maintained authority list, and preserve the source in citations. Leave object titles on the institution’s page under the existing policy. Keep free-text dates and their precision as supplied. Localise only structured year/range/era/undated display. Review the current English date display transformation in `object-date.ts` and the acquisition filter’s raw labels when that layer is implemented. |

## Place-name coverage

Snapshot of the public API on 15 December 2026. The world totals contain 266 distinct top-level labels, matching `resolver-stats`. Of those, 212 exactly match a name in the branch’s country/territory label file. The ISO crosswalk identifies 188 UN members, plus Palestine as an observer. The five members absent from the returned labels were Andorra, Cabo Verde, Liechtenstein, San Marino and São Tomé and Príncipe. [World totals](https://exsitu.org/api/museum-objects/geospatial?zoom=2&minLon=-180&minLat=-90&maxLon=180&maxLat=90) · [UN members](https://www.un.org/en/about-us/member-states)

- **City and site denominators.** Subdivided the zoom-5 bounding box until every leaf was below the 1,000-row cap. Deduplicated by country and normalized site name and removed country-only groups. “City field labels” deduplicates the cluster’s `place_variants` by country and name. These are counts of mapped API labels. The settlement subset uses GeoNames populated-place matches. The distinct settlement ID row also excludes labels explicitly marked as a province, region, district or state, then deduplicates by GeoNames ID. Map sites include settlements and areas. For precise places, a field-only list filter yielded 2,653 records across 27 pages, grouped by country, parent and precise name. [Public API reference](API.md)
- **GeoNames.** The checkout’s `etl/data/gazetteer` is absent in this worktree. The main workspace has `countryInfo.txt`, `cities500.txt`, country ZIPs and `allCountries.zip`. Their standard rows include comma-separated alternate names without language tags. The separately downloaded `alternateNamesV2` archive supplied DE and TR codes. Country matches use the map/ISO crosswalk. City and map-site candidates use exact normalized names or ASCII equivalents in the same country within 25 km. Precise sites use 10 km and exclude settlement features. Language-tagged names marked historic or colloquial were excluded. [GeoNames downloads](https://download.geonames.org/export/dump/)
- **Wikidata.** Queried the repository’s curated top-level QIDs, then the GeoNames ID property for the remaining features. All 44 GeoNames ID batches returned. Excluded 101 IDs linked to multiple Wikidata items from the Wikidata numerator. Coverage counts an explicit locale label, even if it equals the English spelling. These are candidate counts under the stated joins. Transliteration gaps, unlocated city labels and other Wiki items outside the GeoNames crosswalk can lower measured coverage. [Wikidata GeoNames ID](https://www.wikidata.org/wiki/Property:P1566) · [Query service](https://query.wikidata.org/)
- **Search probe.** Both datasets give Egypt as **Ägypten** and **Mısır** for DE and TR. The live `suggest` endpoint returned two Egypt matches among three results for `Ägypten`. `Mısır` returned zero in both `suggest` and artifact `search`. Put reviewed aliases behind all place entry points so both spellings resolve to the same canonical filter. [DE suggestion probe](https://exsitu.org/api/museum-objects/suggest?q=%C3%84gypten) · [TR suggestion probe](https://exsitu.org/api/museum-objects/suggest?q=M%C4%B1s%C4%B1r)

| API layer | Distinct | GeoNames DE | GeoNames TR | Wikidata DE | Wikidata TR | Either DE | Either TR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Top-level API labels (countries, territories, regions and historic units) | 266 | 215 (80.8%) | 215 (80.8%) | 258 (97.0%) | 258 (97.0%) | 258 (97.0%) | 258 (97.0%) |
| UN member states represented | 188 | 188 (100.0%) | 188 (100.0%) | 188 (100.0%) | 188 (100.0%) | 188 (100.0%) | 188 (100.0%) |
| Distinct city field labels on located clusters | 5,571 | 695 (12.5%) | 411 (7.4%) | 1,048 (18.8%) | 824 (14.8%) | 1,145 (20.6%) | 888 (15.9%) |
| City field labels matched to a GeoNames settlement | 1,736 | 695 (40.0%) | 411 (23.7%) | 1,048 (60.4%) | 824 (47.5%) | 1,145 (66.0%) | 888 (51.2%) |
| Distinct matched settlement IDs | 1,730 | 690 (39.9%) | 406 (23.5%) | 1,042 (60.2%) | 819 (47.3%) | 1,139 (65.8%) | 882 (51.0%) |
| Map site groups excluding country-only groups | 7,594 | 1,567 (20.6%) | 945 (12.4%) | 2,517 (33.1%) | 1,955 (25.7%) | 2,725 (35.9%) | 2,109 (27.8%) |
| Distinct precise places within countries and parent places | 351 | 17 (4.8%) | 12 (3.4%) | 32 (9.1%) | 25 (7.1%) | 33 (9.4%) | 26 (7.4%) |

Seeded random samples from records with a differing candidate label. Sampled across top-level labels, confirmed cities, other map sites and precise places where available. GeoNames / Wikidata entries appear in source order. Flags are reasons to hold a candidate for desk review.

| English label (DE sample) | DE candidate, GeoNames / Wikidata | Flag | English label (TR sample) | TR candidate, GeoNames / Wikidata | Flag |
|---|---|---|---|---|---|
| French Guiana | Französisch-Guayana / Französisch-Guayana | — | The Gambia | Gambiya / Gambiya | — |
| Cyprus | Zypern / Zypern | — | Saint Helena | Saint Helena / Saint Helena, Ascension ve Tristan da Cunha | island versus territory group |
| Trinidad and Tobago | Trinidad und Tobago / Trinidad und Tobago | — | Slovenia | Slovenya / Slovenya | — |
| United Kingdom | Vereinigtes Königreich / Vereinigtes Königreich | — | North Korea | Kuzey Kore / Kuzey Kore | — |
| Reunion | Réunion / Réunion | — | Bahrain | Bahreyn / Bahreyn | — |
| East Africa | — / Ostafrika | region or historical unit | Equatorial Guinea | Ekvator Ginesi / Ekvator Ginesi | — |
| Raydah (Yemen) | — / Raida | — | Mexico City (Mexico) | Ciudad de Mexico / Meksiko | sources differ |
| Monroe (United States) | Monroe (Wisconsin) / Monroe | US homonym, confirm state | Tlalmanalco (Mexico) | — / Tlalmanalco de Velázquez | — |
| Hyderābād (India) | Hyderabad / Hyderabad | — | Gqeberha (South Africa) | — / Port Elizabeth | former name, retain Gqeberha |
| Aegina (Greece) | — / Aigina | town or island | Sinjar (Iraq) | Sincar / Sincar | — |
| Marrakesh (Morocco) | Marrakesch / Marrakesch | — | N'Djamena (Chad) | — / Encemine | — |
| Ubon Ratchathani (Provinz) (Thailand) | Ubon Ratchathani / Ubon Ratchathani | source says province, match is a settlement | Malda (India) | — / English Bazar | check city and municipality scope |
| Benin City (Nigeria) | Benin-Stadt / Benin Stadt | sources differ | Jaffa (Israel) | Yafa / Yafa | — |
| Province du Kénédougou (Burkina Faso) | — / Kénédougou | area or feature, check scope | Sichuan (China) | Siçuan / Siçuan | area or feature, check scope |
| Maputo Province (Mozambique) | Provinz Maputo / Provinz Maputo | area or feature, check scope | Logone River (Chad) | — / Logon Nehri | area or feature, check scope |
| Ryukyu Islands (Japan) | — / Ryūkyū-Inseln | area or feature, check scope | Republic of Benin (Benin) | Benin / Benin | country-level label in a site group |
| Tehran Province (Iran) | Teheran / Teheran | province name reads like the city | Ramisiyum (Egypt) | — / Ramesseum | — |
| Nikunau Island (Kiribati) | — / Nikunau | area or feature, check scope | Seram Island (Indonesia) | — / Seram Adası | area or feature, check scope |
| Fort McHenry (Baltimore, United States) | Fort McHenry National Monument and Historic Shrine / Fort McHenry National Monument and Historic Shrine | site versus protected area | Bogor Botanical Gardens (Bogor, Indonesia) | — / Bogor Botanik Bahçeleri | — |
| Nijō Castle (Kyoto, Japan) | — / Burg Nijō | — | Red Fort (Delhi, India) | Kızıl Kale / Kızıl Kale | shared name, keep the Delhi qualifier |

## Recommendation and estimated effort

| Layer | Work and estimate |
|---|---|
| Countries and territories | **2–4 person-days** for DE/TR. Start with the existing IDs and UN/ICJ naming decisions. Approve one display label per ID and locale, with explicit exceptions or English fallback. Use this same lookup for filters, record text and the existing label renderer. Keep regions and historic units out of the country list. |
| Cities and sites | **5–10 person-days** for the DE/TR lookup and a reviewed first batch of high-traffic settlements. Keep long-tail and unreviewed features on English fallback. Precise sites, archipelagos and regions need individual review. Budget **1–3 days per additional review batch**, depending on match quality. |
| Search aliases | **3–5 person-days** for ID-based aliases across filter search, suggestions and artifact search, with collision tests. Resolve `Ägypten` and `Mısır` to the canonical `Egypt` filter. Keep country and parent-place qualifiers for homonyms. Preserve the user’s query, API values and permalink paths. |
| Another LTR language | **2–4 person-days** per language for `messages/<locale>.json`, About/Methodology Markdown, locale routing and alternates, ICU plural/ordinal rules, font coverage, native reading and width checks. Add the separate country-name review if requested. Languages with inflection may need full message templates around place names. |
| First RTL language | **4–7 extra person-days** for direction-aware navigation, logical CSS, bidi isolation for record numbers/coordinates/URLs, typefaces, mixed-direction search and OG rendering, then native review. Reuse that foundation for the second RTL language. Keep geographic directions and geometry fixed. |

### Place search acceptance criteria

- Use the same place resolver in filter search, suggestions and artifact search. Index canonical names and reviewed aliases across languages. Resolve queries to IDs before filtering. The language of the interface can influence ranking, and aliases remain searchable from every interface language.
- Rank exact names and aliases first, then forgiving matches, then prefix and word matches. Use Unicode normalization and alias-language casing for exact matches. The forgiving key tolerates accents, dotted and dotless Turkish I, and spacing and hyphen variants. Keep source fields, display labels and identifiers as stored.
- Test uppercase, lowercase, mixed case, missing accents, decomposed Unicode and multiple words across the whole alias inventory. Representative cases include `Mısır / MISIR / Misir`, `Ägypten / ÄGYPTEN / Agypten`, `İstanbul / ISTANBUL`, `Zürich / ZURICH` and `São Paulo / SAO PAULO`. Each variant must reach the same place ID and yield the same artifacts under the same filters.
- Offer qualified suggestions when multiple places share a name or search key. Test same-name cities in different countries, and distinct labels that collapse after accent removal. Keep inventory-number matching on its existing path.

Suggested order after EN/DE/TR: French (Louvre and source records), Arabic (origin audiences and RTL groundwork), Spanish, Italian, Dutch, Greek and Hebrew. These are effort estimates, with no usage ranking assumed.

## Before release

Rebase on main after this review. The branch was 54 commits behind local main at the end of the follow-up. The initial review was 51 commits behind. Bring forward the Cite control and its stable identifiers, the record bar and record links, grid sizing and map behavior, precise-place drill-down, plus the shortened English copy and current collection counts. Resolve these against the locale routes and messages, then repeat locale, link and narrow-screen checks. Have a native German speaker read the DE copy.

## Local follow-up

The local DE/TR preview now uses the same display names in the map, filter list, breadcrumbs, group cards, entity pages, and record panels. The display catalog covers the 188 represented UN members and Palestine, plus 22 country-qualified city names with matching source evidence. Names outside the catalog use the existing labels. Detail levels from the basemap use provider translations when available. Country overlays still follow Ex Situ’s map policy and labels such as Türkiye use a display-only override.

The search box indexes country names in all three languages and country-qualified city aliases. It also checks a 15 December 2026 snapshot of 7,589 country-qualified map site groups when the live suggestions return fewer spelling variants. It keeps the live suggestions alongside that fallback. Refresh the snapshot from the same API aggregation documented above when reviewing a new data release. The Turkish alias `MISIR` resolves to the same `place=Egypt` URL and artifact query as `Mısır`. Source place values and archive links keep their original spelling.

The local preview also includes DE/TR record date patterns, localized Open Graph titles and image credits, Markdown export labels, and sitemap language alternates. TypeScript and 144 tests passed in the follow-up. Nine integration tests ran only when their endpoints were configured and were skipped in the default run. Free-text dates, official institution names, unreviewed place names, technical API values and machine-readable export fields retain the source wording. The existing “Send feedback” flow and Methodology corrections section cover place-name corrections.

| File or area | Follow-up change |
|---|---|
| `frontend/messages/{en,de,tr}.json` | Added the Open Graph image-credit key and the Markdown export messages for headings, table labels, summaries and precision. |
| `frontend/lib/origin-display*`, `mapped-site-*` | Added the display names and search fallback described above. |
| Locale pages, feed, records, maps, Open Graph, sitemap and Markdown export | Use the active language for display and metadata. URLs and API filter values continue to use canonical identities. |

## Final language proof

Read the German and Turkish About, Methodology, Collections and API pages against the branch’s English source. The prose pass tightened formal German and idiomatic Turkish, including provenance terminology, uncertainty and precision statements, licence table headings, and technical API descriptions. Markdown slots, section anchors, links and message arguments were checked against English. The branch’s shorter UN/ICJ rule remains the basis of all three Methodology pages.

The root and existing unprefixed page addresses use English. Language preference headers do not redirect them to German or Turkish. German and Turkish use `/de` and `/tr`. The 15 local routes passed HTTP and language checks. The production build generated 41 pages, and its temporary localhost server passed checks for the English home and About pages, German Methodology and record pages, and Turkish Collections and filtered map pages.

The branch’s About pages still use the 9 December snapshot and the corresponding source copy. Align them with main’s current English source during integration. The API overview and the API reference currently make different statements about searching titles. Resolve the English source before adjusting those translations.

## Change log

One row per affected key or code location. Long entries show the changed phrase or a condensed excerpt. Paths are relative to `frontend/`.

| File | Key or section | Before | After | Reason |
|---|---|---|---|---|
| `app/[locale]/(site)/collection/[slug]/[place]/[site]/page.tsx` | Metadata count argument | Formatted string | Numeric count | Let ICU select and format the count. |
| `app/[locale]/(site)/collection/[slug]/[place]/page.tsx` | Metadata count argument | Formatted string | Numeric count | Let ICU select and format the count. |
| `app/[locale]/(site)/collections/page.tsx` | Collections table selector | table stack | table stack fd-collections-table | Identify the licence and source columns independently of language. |
| `app/[locale]/(site)/collections/page.tsx` | Direct collection licence labels | Hard-coded English descriptions | Locale message for generic wording, original rights token or credit | Translate UI wording for the licences. |
| `app/[locale]/(site)/place/[slug]/site/[site]/page.tsx` | Metadata count argument | Formatted string | Numeric count | Let ICU select and format the count. |
| `components/minimal/minimal.css` | Phone source/licence font size | Match English label text | Match source and licence column positions | Apply the existing 13px font in DE and TR. |
| `content/about.de.md` | Intro | Ex Situ hilft nachzuverfolgen, woher Objekte in Museumssammlungen kommen und wer sie heute aufbewahrt. | Mit Ex Situ können Sie nachvollziehen, woher Objekte in Museumssammlungen stammen und welche Institution sie heute aufbewahrt. | Natural phrasing with the same source meaning. |
| `content/about.de.md` | Provenance | Wir beanspruchen keine rechtliche oder provenienzbezogene Autorität. | Wir beanspruchen keine Autorität in Rechts- oder Provenienzfragen. | Natural phrasing with the same source meaning. |
| `content/about.de.md` | Why | Ex Situ bringt diese Datensätze in einen Index, als Al-Shirqat (Assur). | Ex Situ führt diese Datensätze unter Al-Shirqat (Assur) in einem Index zusammen. | Natural phrasing with the same source meaning. |
| `content/about.de.md` | Why heading | Warum wir es gebaut haben | Warum es Ex Situ gibt | Natural phrasing with the same source meaning. |
| `content/about.tr.md` | API | REST API, MCP sunucusu ve Linked Art; yerlere, eserlere ve kurumlara doğrudan erişim sağlar. | REST API, MCP sunucusu ve Linked Art, yerlere, eserlere ve kurumlara doğrudan erişim sağlar. | Natural phrasing with the same source meaning. |
| `content/about.tr.md` | How | her köken yerini haritada bulur ve ona bugünkü adını veririz | eserlerin kökenini haritada bulur ve yerin bugünkü adını kullanırız | Natural phrasing with the same source meaning. |
| `content/about.tr.md` | Intro | Ex Situ, müze koleksiyonlarındaki eserlerin nereden geldiğini ve bugün kimin elinde olduğunu izlemeye yardım eder. | Ex Situ, müze koleksiyonlarındaki eserlerin nereden geldiğini ve bugün hangi kurumda bulunduğunu izlemenizi sağlar. | Natural phrasing with the same source meaning. |
| `content/about.tr.md` | Provenance | Kurumların kaydettiklerini gösteririz. | Kurumların kaydettiklerini gösteriyoruz. | Natural phrasing with the same source meaning. |
| `content/about.tr.md` | Why | İade ve onarım üzerine çalışanlar | İade ve telafi üzerine çalışanlar | Natural phrasing with the same source meaning. |
| `content/methodology.de.md` | §1 | der dokumentierte Ursprung | der dokumentierte Herkunftsort | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §2 | „Near East“ erscheint als Southwest Asia and North Africa | „Naher Osten“ erscheint als Südwestasien und Nordafrika | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §2 | mit mehreren möglichen Ursprüngen erscheint unter jedem | mit mehreren möglichen Herkunftsorten erscheint unter jedem dieser Orte | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §2 | Jeder Punkt trägt eine dieser Genauigkeitsstufen. | Für jeden Punkt wird eine dieser Genauigkeitsstufen angegeben. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §3 | Ländernamen, country-rule paragraph, four examples and shading note | Für alle Ländernamen gilt der Sprachgebrauch der Vereinten Nationen und des Internationalen Gerichtshofs. Siehe … | Use the same short UN/ICJ rule and reference in all three languages. |
| `content/methodology.de.md` | §4 | Datierungen stammen von der Institution, in ihrer Genauigkeit. | Datierungen stammen von der Institution und werden mit der angegebenen Genauigkeit wiedergegeben. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §6 | mit Inventarnummer, Institution und dem, was falsch ist. | und geben Sie die Inventarnummer, die Institution und den Fehler an. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.de.md` | §7 | vom Ursprung zur Institution | vom Herkunftsort zur Institution | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.md` | §3 | Country labels, country-rule paragraph, four examples and shading note | Country names follow the usage of the United Nations and the International Court of Justice, applied to every country alike. See … | Use the same short UN/ICJ rule and reference in all three languages. |
| `content/methodology.tr.md` | Intro | Ex Situ köken yerlerini nasıl okur ve haritaya nasıl yerleştirir. | Ex Situ’nun köken bilgilerini nasıl okuduğu ve haritada nasıl gösterdiği. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §1 | kaynağın yazdığı haliyle yer adı | yer adının kaynakta yazıldığı biçimi | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §2 | Yerler bugünkü adını taşır, ardından yerin eski adı gelir | Yerler bugünkü adlarıyla gösterilir. Varsa eski adları parantez içinde yer alır | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §2 | “Near East”, Southwest Asia and North Africa olarak görünür. | “Yakın Doğu”, Güneybatı Asya ve Kuzey Afrika olarak gösterilir. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §2 | Bu kararların bir kısmı masa başı incelemesidir, kurumla yapılan bir teyit değildir. | Bu kararların bir kısmını kurumla görüşmeden, masa başı incelemesiyle alırız. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §2 | Her nokta şu hassasiyet düzeylerinden birini taşır. | Her nokta için şu hassasiyet düzeylerinden biri belirtilir. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §3 | Ülke adları, country-rule paragraph, four examples and shading note | Tüm ülke adlarında Birleşmiş Milletler ve Uluslararası Adalet Divanının kullanımı esas alınır. Bkz. … | Use the same short UN/ICJ rule and reference in all three languages. |
| `content/methodology.tr.md` | §4 | Tarihler kurumundur, verdiği hassasiyetle. | Tarihler kurumun belirttiği hassasiyetle gösterilir. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §4 | eserin onu elinde bulunduran kuruma girdiği yıldır | eserin bugünkü kurumuna girdiği yıldır | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §5 | Dizin bir anlık görüntüdür. | Dizin, kayıtların dizine alındığı tarihteki hâlini yansıtır. | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §6 | Eser sayfasındaki “Geri bildirim gönder”i kullanın ya da envanter numarası, kurum ve neyin yanlış olduğuyla … | Eser sayfasından “Geri bildirim gönder” seçeneğini kullanın veya [contact@exsitu.org](mailto:contact@exsitu.org) adresine … | Source meaning, natural phrasing and consistent terminology. |
| `content/methodology.tr.md` | §7 | masa başı incelemesinden bir eşleşme olduğunda | masa başı incelemesinde bir eşleşme bulunduğunda | Source meaning, natural phrasing and consistent terminology. |
| `messages/de.json` | access.sans | Sans | Serifenlos | Localise the font family label. |
| `messages/de.json` | collectionsPage.aggregatorRule | Aus Europeana erfassen wir nur Objekte mit einem Ursprung außerhalb Europas, kartierbarem Ursprung und Institutionsstandort und … | Aus Europeana erfassen wir nur Objekte, deren Herkunftsort außerhalb Europas liegt, deren Herkunftsort und Institution sich auf … | Clarify the origin, location and image requirements. |
| `messages/de.json` | collectionsPage.counts | …/live&gt; ist der Ursprung verortet, b… | …/live&gt; ist die Herkunft verortet, b… | Natural wording and consistent origin terminology. |
| `messages/de.json` | collectionsPage.description | …titutionen, wie jeder Datensatz bezogen wurde und welche Lizenzbedingungen gelten. Die Zahlen stammen aus dem laufenden Index. | …titutionen, die Herkunft der Datensätze und die geltenden Lizenzbedingungen. Die Zahlen stammen aus dem aktuellen Index. | Clarify dataset provenance and live counts. |
| `messages/de.json` | collectionsPage.direct | …en werden} other {# Sammlungen werden}} direkt bei der Institution gelesen. Die übri… | …en werden} one {# Sammlung wird} other {# Sammlungen werden}} direkt von der Institution übernommen. Die übri… | Correct number agreement and acquisition wording. |
| `messages/de.json` | collectionsPage.licenceCc0Marked | — | CC0 bei Kennzeichnung als gemeinfrei | Translate generic licence wording and preserve rights codes and credits. |
| `messages/de.json` | collectionsPage.licenceImages | — | Bilder {terms} | Translate generic licence wording and preserve rights codes and credits. |
| `messages/de.json` | collectionsPage.licenceOpenData | — | Offene Daten | Translate generic licence wording and preserve rights codes and credits. |
| `messages/de.json` | collectionsPage.tellUs | Wenn Ihre Institution offene Daten veröffentlicht, die hier fehlen, oder wenn wir Ihre Bedingungen falsch wiedergeben, … | Bitte &lt;mail&gt;schreiben Sie uns&lt;/mail&gt;, wenn Ihre Institution hier noch nicht aufgeführte offene Daten veröffentlicht oder wenn wir … | Natural formal request with the same link. |
| `messages/de.json` | developersPage.mcpIntro | Ein nur lesender Model-Context-Protocol-Server für KI-Clients wie Claude. Er beantwo… | Ein Model-Context-Protocol-Server mit Lesezugriff. Er beantwo… | Apply the public wording rule. |
| `messages/de.json` | developersPage.movement | &lt;b&gt;Bewegung.&lt;/b&gt; Die Verbindung vom Herkunftsort zur aufbewahrenden Institution als Linked-Art-Provenance-Activity mit einem Move … | &lt;b&gt;Verlagerung.&lt;/b&gt; Die Verbindung vom Herkunftsort zur aufbewahrenden Institution als Linked-Art-Provenance-Activity mit einem … | Use consistent origin and movement terms. |
| `messages/de.json` | developersPage.search | …ne verorteten Ursprung sind enthal… | …ne verortete Herkunft sind enthal… | Use consistent origin terminology. |
| `messages/de.json` | developersPage.totals | …nstitution, mit dem Anteil der Objekte mit verortetem Ursprung. | …nstitution, einschließlich des Anteils der Objekte mit verorteter Herkunft. | Use consistent origin terminology and natural sentence structure. |
| `messages/de.json` | entity.located | Objekte mit verortetem Ursprung | Objekte mit verorteter Herkunft | Use consistent origin terminology. |
| `messages/de.json` | feed.atMuseum | {name} beim Museum | {name} auf der Museumsseite | Clarify the link opens the museum page. |
| `messages/de.json` | feed.colInstitutionLatitude | Breite der Institution | Breitengrad der Institution | Use the geographic term. |
| `messages/de.json` | feed.colInstitutionLongitude | Länge der Institution | Längengrad der Institution | Use the geographic term. |
| `messages/de.json` | feed.colInventory | Inventar | Inventarnummer | Use the inventory-number term. |
| `messages/de.json` | feed.colLatitude | Breite | Breitengrad | Use the geographic term. |
| `messages/de.json` | feed.colLongitude | Länge | Längengrad | Use the geographic term. |
| `messages/de.json` | feed.unlocated | Ohne Ortsangabe | Ohne Verortung | Distinguish lack of a location from lack of a source name. |
| `messages/de.json` | feed.viewColumn | Feed | Übersicht | Use German for this view. |
| `messages/de.json` | map.half | Halbbild | Halb | Match the half-map control. |
| `messages/de.json` | meta.countFrom | {count} Objekte aus {place} | {count, plural, one {# Objekt} other {# Objekte}} aus {place} | Format counts in the active locale and use singular in EN/DE. |
| `messages/de.json` | meta.countFromIn | {count} Objekte aus {place} in: {collection} | {count, plural, one {# Objekt} other {# Objekte}} aus {place} in {collection} | Format counts in the active locale and use singular in EN/DE. |
| `messages/de.json` | meta.located | {count, plural, one {# Objekt mit verortetem Ursprung} other {# Objekte mit verortetem Ursprung}} | {count, plural, one {# Objekt mit verorteter Herkunft} other {# Objekte mit verorteter Herkunft}} | Use consistent origin terminology and the right plural form. |
| `messages/de.json` | methodologyPage.field | Als Ursprung gelesenes Feld | Als Herkunftsort verwendetes Feld | Use the same term for origin place. |
| `messages/de.json` | methodologyPage.mapping.movement.concept | Bewegung | Verlagerung | Use the same movement term as the API overview. |
| `messages/de.json` | methodologyPage.origins.smvk.field | Der Fundort auf der Datensatzseite, sonst der Ort der Herstellung, des Ursprungs oder der Nutzung. | Der Fundort im Datensatz, sonst der Herstellungsort, Herkunftsort oder Nutzungsort. | Use the same term for origin place. |
| `messages/de.json` | methodologyPage.precision.country | Der Mittelpunkt eines Landes oder einer Region, die die Quelle als eines führt. Keine Stätte. | Der Mittelpunkt eines Landes oder einer Region, die die Quelle als Land führt. Keine Stätte. | Clarify the point represents a country or comparable region. |
| `messages/de.json` | nav.about | Über | Info | Natural short label. “Über Ex Situ” wrapped at 375px. |
| `messages/de.json` | record.related | Verwandtes | Weitere Links | The heading introduces linked places, collections and acquisition years. |
| `messages/de.json` | record.sourceRecord | Originaldatensatz | Quelldatensatz | Use the term for the source record. |
| `messages/en.json` | collectionsPage.direct | …lections are} other {# c… | …lections are} one {# collection is} other {# c… | Correct number agreement and acquisition wording. |
| `messages/en.json` | collectionsPage.licenceCc0Marked | — | CC0 where marked public domain | Translate generic licence wording and preserve rights codes and credits. |
| `messages/en.json` | collectionsPage.licenceImages | — | Images {terms} | Translate generic licence wording and preserve rights codes and credits. |
| `messages/en.json` | collectionsPage.licenceOpenData | — | Open data | Translate generic licence wording and preserve rights codes and credits. |
| `messages/en.json` | developersPage.mcpIntro | …tocol server, for AI clients such as Claude. It answers… | …tocol server. It answers… | Apply the public wording rule. |
| `messages/en.json` | meta.countFrom | {count} artifacts from {place} | {count, plural, one {# artifact} other {# artifacts}} from {place} | Format counts in the active locale and use singular in EN/DE. |
| `messages/en.json` | meta.countFromIn | {count} artifacts from {place} in {collection} | {count, plural, one {# artifact} other {# artifacts}} from {place} in {collection} | Format counts in the active locale and use singular in EN/DE. |
| `messages/tr.json` | access.sans | Sans | Tırnaksız | Localise the font family label. |
| `messages/tr.json` | access.serif | Serif | Tırnaklı | Localise the font family label. |
| `messages/tr.json` | collectionsPage.aggregator | Sayılar kurumun tüm varlığını değil, Ex Situ’nun dizinlediğini gösterir. Bazı kayıtlar Europeana ya da museum-digital üzerinden … | Sayılar, kurumun tüm koleksiyonunu değil, Ex Situ’nun dizinlediği eserleri gösterir. Bazı kayıtlar Europeana ya da museum-digital … | Use collection and reuse terminology. |
| `messages/tr.json` | collectionsPage.aggregatorRule | …urumu haritalanabilen ve görseli yüklenen eserleri dizinliyoruz; doğa tarihi dışarıda bırakılır. | …urumu haritada gösterilebilen ve görseli yüklenen eserleri dizinliyoruz. Doğa tarihi kapsam dışı. | Clarify the origin, location and image requirements. |
| `messages/tr.json` | collectionsPage.counts | Ex Situ &lt;live&gt;{institutions} kurumdan&lt;/live&gt; &lt;live&gt;{total} eseri&lt;/live&gt; dizinliyor. &lt;live&gt;{located}&lt;/live&gt; eserin kökeni … | Ex Situ, &lt;live&gt;{institutions} kurumdan&lt;/live&gt; &lt;live&gt;{total} eseri&lt;/live&gt; dizinliyor. &lt;live&gt;{located}&lt;/live&gt; eserin kökeni … | Natural wording and consistent origin terminology. |
| `messages/tr.json` | collectionsPage.description | Ex Situ’nun dizinlediği kurumlar, her veri setinin nasıl edinildiği ve geçerli lisans koşulları. Sayılar canlı dizinden gelir. | Ex Situ’nun dizinlediği kurumlar, veri kümelerinin nasıl edinildiği ve geçerli lisans koşulları. Sayılar güncel dizinden alınır. | Clarify dataset provenance and live counts. |
| `messages/tr.json` | collectionsPage.direct | {count, plural, =0 {Bazı koleksiyonlar} other {# koleksiyon}} doğrudan kurumdan okunuyor. Diğerleri Europeana üzerinden geliyor. … | {count, plural, =0 {Bazı koleksiyonların} other {# koleksiyonun}} kayıtları doğrudan kurumdan, diğerlerininki Europeana üzerinden … | Correct number agreement and acquisition wording. |
| `messages/tr.json` | collectionsPage.licenceCc0Marked | — | Kamu malı olarak işaretlenenler CC0 | Translate generic licence wording and preserve rights codes and credits. |
| `messages/tr.json` | collectionsPage.licenceImages | — | Görseller {terms} | Translate generic licence wording and preserve rights codes and credits. |
| `messages/tr.json` | collectionsPage.licenceOpenData | — | Açık veri | Translate generic licence wording and preserve rights codes and credits. |
| `messages/tr.json` | developersPage.mcpIntro | Claude gibi yapay zekâ istemcileri için salt okunur bir Model Context Protocol sunucusu. Dizinle ilgili soruları yanıtlar ve her … | Salt okunur bir Model Context Protocol sunucusu. Dizinle ilgili soruları yanıtlar ve her yanıt için Ex Situ’daki ilgili sayfaya … | Apply the public wording rule. |
| `messages/tr.json` | developersPage.params | Tüm parametreler GitHub’daki &lt;ref&gt;API başvurusunda&lt;/ref&gt;. | Tüm parametreler GitHub’daki &lt;ref&gt;API başvuru kılavuzunda&lt;/ref&gt;. | Natural name for the API reference. |
| `messages/tr.json` | developersPage.totals | &lt;b&gt;Toplamlar ve nitelik.&lt;/b&gt; Tüm dizin ve her kurum için sayılar; kökeni konumlandırılmış eserlerin oranıyla. | &lt;b&gt;Toplamlar ve nitelik.&lt;/b&gt; Dizin geneli ve her kurum için sayılar ile kökeni haritada gösterilen eserlerin oranı. | Use consistent origin terminology and natural sentence structure. |
| `messages/tr.json` | entity.from | Nereden | Köken | Use consistent origin terminology. |
| `messages/tr.json` | entity.siteEverywhere | Alanın tüm koleksiyonlardaki sayfası | Tüm koleksiyonlarda bu alan | Shorten the cross-collection link. |
| `messages/tr.json` | feed.atMuseum | {name}: müze sayfasında | Müze sayfasında {name} | Clarify the link opens the museum page. |
| `messages/tr.json` | feed.capped | Seçimde {total} eser var; dışa aktarma ilk {cap} tanesini içerir. | Seçimde {total} eser var. İlk {cap} eser dışa aktarılabilir. | Natural wording for the export cap. |
| `messages/tr.json` | feed.colFrom | Nereden | Köken | Use consistent origin terminology. |
| `messages/tr.json` | feed.colInventory | Envanter | Envanter no. | Use the inventory-number term. |
| `messages/tr.json` | feed.go | Git | Uygula | Name the filter action. |
| `messages/tr.json` | feed.loadFailed | Filtreler yüklenemedi. Tekrar dene | Filtreler yüklenemedi. Tekrar deneyin | Use a consistent form of address. |
| `messages/tr.json` | feed.noResults | “{query}” için sonuç yok. Bir yer, müze, başlık veya envanter numarası deneyin. | “{query}” için sonuç yok. Yer, müze veya eser adı ya da envanter numarasıyla aramayı deneyin. | Natural search instructions. |
| `messages/tr.json` | meta.countFrom | {place} kökenli {count} eser | {place} kökenli {count, number} eser | Format counts in the active locale and use singular in EN/DE. |
| `messages/tr.json` | meta.countFromIn | {collection}: {place} kökenli {count} eser | {collection}: {place} kökenli {count, number} eser | Format counts in the active locale and use singular in EN/DE. |
| `messages/tr.json` | meta.located | {count, plural, one {kökeni konumlandırılmış # eser} other {kökeni konumlandırılmış # eser}} | {count, plural, other {Kökeni haritada gösterilen # eser}} | Use consistent origin terminology and the right plural form. |
| `messages/tr.json` | methodologyPage.description | Ex Situ köken yerlerini nasıl okur, haritada nasıl bulur, hassasiyeti ve belirsizliği nasıl belirtir, neyi dışarıda bırakır ve düzeltme nasıl bildirilir. | Ex Situ’nun köken yerlerini haritada nasıl bulduğu, hassasiyeti ve belirsizliği nasıl belirttiği, neleri dışarıda bıraktığı ve düzeltme bildirme yolu. | Natural description of the source. |
| `messages/tr.json` | methodologyPage.mapping.movement.api | Bir Provenance Activity içinde, köken yerinden kurumun yerine bir Move | Provenance Activity içinde, köken yerinden kurumun bulunduğu yere uzanan bir Move | Natural word order for the same relationship. |
| `messages/tr.json` | methodologyPage.origins.europeana.field | …ropeana’nın yer zenginleştirmesi yalnızca sağlayıcı yer vermediğinde ku… | …ropeana’nın eklediği yer bilgisi, yalnızca sağlayıcı yer belirtmediğinde ku… | Clarify Europeana adds place data. |
| `messages/tr.json` | methodologyPage.precision.country | Bir ülkenin ya da kaynağın ülke olarak kaydettiği bir bölgenin merkez noktası. Bir alan değildir. | Bir ülkenin veya kaynağın ülke olarak kaydettiği bir bölgenin merkez noktası. Belirli bir alanı göstermez. | Clarify the point represents a country or comparable region. |
| `messages/tr.json` | record.from | Nereden | Köken | Use consistent origin terminology. |
| `messages/tr.json` | record.related | İlgili | İlgili bağlantılar | The heading introduces linked places, collections and acquisition years. |
| `messages/tr.json` | record.to | → | yönünde | Give the arrow a spoken direction label. |

### Final proof changes

| File or key | Before | After |
|---|---|---|
| `content/about.de.md` | Jeder Datensatz ist ein Bogen von diesem Ort zur aufbewahrenden Institution, mit Inventarnummer und Link … | Jeder Datensatz erscheint als Bogen vom Herkunftsort zur aufbewahrenden Institution und enthält die … |
| `content/about.de.md` | Er sagt nicht, ob ein Objekt seinen Standort wechseln sollte. | Der Index trifft keine Aussage darüber, ob ein Objekt seinen Standort wechseln sollte. |
| `content/about.de.md` | Seitenaufrufe und einige wenige Ereignisse werden mit einem selbst betriebenen Umami gezählt: keine … | Mit einer selbst betriebenen Umami-Instanz zählen wir Seitenaufrufe und wenige ausgewählte Ereignisse, … |
| `content/about.de.md` | Eine dünn besetzte Gegend auf der Karte bedeutet meist, dass offene Daten fehlen. | Sind in einer Gegend nur wenige Verbindungen zu sehen, fehlen dort meist offene Daten. |
| `content/about.de.md` | oder sehen Sie sich die [Sammlungen](/collections) an. | oder erkunden Sie die [Sammlungen](/collections). |
| `content/about.tr.md` | hangi kurumda bulunduğunu izlemenizi sağlar | hangi kurumda bulunduğunu görmenizi sağlar |
| `content/about.tr.md` | Her kayıt o yerden eseri elinde bulunduran kuruma uzanan bir yaydır; envanter numarasını ve kurumun … | Her kayıt, köken yerinden eseri elinde bulunduran kuruma uzanan bir yayla gösterilir. Kayıtta envanter … |
| `content/about.tr.md` | Bir yere ait kayıtlar birçok veri tabanına dağılmıştır; çoğu zaman da bir koleksiyoncunun ya da sömürge … | Bir yere ait kayıtlar, çoğu zaman koleksiyoncuların ya da sömürge yönetimlerinin kullandığı adlarla … |
| `content/about.tr.md` | Bir eserin yer değiştirmesi gerekip gerekmediğini söylemez. | Dizin, bir eserin yer değiştirmesi gerekip gerekmediğine dair bir görüş belirtmez. |
| `content/about.tr.md` | Sayfa görüntülemeleri ve birkaç olay, kendi sunucumuzdaki Umami ile sayılır: çerez yok, IP adresi yok, … | Kendi sunucumuzdaki Umami ile çerez kullanmadan, IP adresi veya kişisel veri toplamadan sayfa … |
| `content/about.tr.md` | Haritada bir bölgenin seyrek görünmesi genellikle açık veri eksikliği demektir. | Haritada bir bölgede az bağlantı görünmesi genellikle açık veri eksikliğinden kaynaklanır. |
| `content/methodology.de.md` | Wie Ex Situ Herkunftsorte liest und auf die Karte bringt. | Wie Ex Situ Herkunftsangaben auswertet und die Orte auf der Karte darstellt. |
| `content/methodology.de.md` | in der Schreibweise der Quelle bleiben bei jedem Datensatz. | in der Schreibweise der Quelle bleiben in jedem Datensatz erhalten. |
| `content/methodology.de.md` | Es sagt nichts darüber, wie das Objekt dorthin gelangt ist. | Der Begriff sagt nichts darüber aus, wie das Objekt dorthin gelangt ist. |
| `content/methodology.de.md` | Mehrdeutige Orte werden markiert. | Mehrdeutige Ortsangaben werden markiert. |
| `content/methodology.de.md` | und zählt in Summen nur einmal. | und wird in den Gesamtzahlen nur einmal gezählt. |
| `content/methodology.de.md` | Datensätze enthalten oft mehrdeutige Orte, weite Regionen oder keine Datierung. | Datensätze enthalten oft mehrdeutige Ortsangaben, nennen nur eine größere Region oder enthalten keine … |
| `content/methodology.de.md` | wo eine Zuordnung aus einer Schreibtischprüfung vorliegt. | wenn sich bei einer Schreibtischprüfung eine Zuordnung ergibt. |
| `content/methodology.tr.md` | Açık verileri, katalog dışa aktarımlarını ve kamuya açık koleksiyon sayfalarını okuruz. | Açık verileri, kataloglardan aktarılan dosyaları ve kamuya açık koleksiyon sayfalarını inceleriz. |
| `content/methodology.tr.md` | Envanter numarası, kaynak bağlantısı ve yer adının kaynakta yazıldığı biçimi her kayıtta kalır. | Her kayıtta envanter numarası, kaynak bağlantısı ve yer adının kaynaktaki yazımı korunur. |
| `content/methodology.tr.md` | Birden çok olası kökeni olan bir kayıt her birinin altında görünür ve toplamlarda bir kez sayılır. | Birden çok olası kökeni olan bir kayıt bu yerlerin her birinde görünür ve toplamda bir kez sayılır. |
| `content/methodology.tr.md` | Kayıtlı bir nokta kaynağıyla çelişiyorsa noktayı kaldırırız ve eser konumsuz kalır. | Kayıtlı konum kaynakla çelişiyorsa haritadaki noktayı kaldırırız. Eser dizinde konum bilgisi olmadan kalır. |
| `content/methodology.tr.md` | Edinim yılı, eserin bugünkü kurumuna girdiği yıldır. | Edinim yılı, eserin bugün bulunduğu kurumun koleksiyonuna girdiği yıldır. |
| `content/methodology.tr.md` | Kayıtlarda çoğu zaman belirsiz yerler, geniş bölgeler bulunur ya da tarih yoktur. Hassasiyet uydurmayız. | Kayıtlarda çoğu zaman belirsiz yerler veya geniş bölgeler belirtilir ya da tarih bilgisi bulunmaz. … |
| `content/methodology.tr.md` | Görseller, kaynak bilgisiyle kurumun sunucusundan yüklenir. | Görseller kurumun sunucusundan yüklenir ve kurumun belirttiği kaynak bilgisiyle gösterilir. |
| `messages/de.json:collectionsPage.located` | Verortet | Verortete Herkunft |
| `messages/de.json:collectionsPage.description` | Die von Ex Situ erfassten Institutionen, die Herkunft der Datensätze und die geltenden … | Die von Ex Situ erfassten Institutionen, ihre Datenquellen und die geltenden Lizenzbedingungen. Die … |
| `messages/de.json:developersPage.open` | Der Index ist offen lesbar. Alles Folgende ist nur lesend und braucht keinen Schlüssel. Die … | Der Index ist öffentlich zugänglich. Die folgenden Schnittstellen bieten Lesezugriff ohne Schlüssel. Die … |
| `messages/de.json:developersPage.base` | Die Basis-URL ist &lt;b&gt;{api}&lt;/b&gt;. Die ältere Adresse exsitu.app antwortet genauso. Filterwerte sind exakte … | Die Basis-URL ist &lt;b&gt;{api}&lt;/b&gt;. Die frühere Adresse exsitu.app liefert dieselben Antworten. Geben Sie … |
| `messages/de.json:developersPage.byCountry` | &lt;b&gt;Objekte nach Land oder Institution.&lt;/b&gt; Eine seitenweise Liste. Land oder Institution ist erforderlich. | &lt;b&gt;Objekte nach Land oder Institution.&lt;/b&gt; Eine paginierte Liste. Geben Sie ein Land oder eine Institution an. |
| `messages/de.json:developersPage.linkedIntro` | Jede Antwort hat je Adresse eine Darstellung. Es gibt keine Content Negotiation und keine Endung .json. … | Pro Adresse gibt es eine Darstellung. Die API unterstützt weder Content Negotiation noch die Endung … |
| `messages/de.json:developersPage.rate` | Der MCP-Endpunkt erlaubt 300 Anfragen pro Minute von einer Adresse und 1.200 pro Minute insgesamt. Für … | Der MCP-Endpunkt erlaubt 300 Anfragen pro Minute je Adresse und insgesamt 1.200 pro Minute. Für … |
| `messages/tr.json:collectionsPage.located` | Konumlu | Konumu belirlenenler |
| `messages/tr.json:collectionsPage.direct` | {count, plural, =0 {Bazı koleksiyonların} other {# koleksiyonun}} kayıtları doğrudan kurumdan, … | {count, plural, =0 {Bazı koleksiyonların} other {# koleksiyonun}} kayıtlarını doğrudan kurumdan, diğer … |
| `messages/tr.json:developersPage.open` | Dizin okumaya açıktır. Aşağıdakilerin tümü salt okunurdur ve anahtar gerektirmez. REST uç noktaları JSON … | Dizin herkese açıktır. Aşağıdaki arayüzler salt okunurdur ve erişim anahtarı gerektirmez. REST uç … |
| `messages/tr.json:developersPage.base` | Temel adres &lt;b&gt;{api}&lt;/b&gt;. Eski adres exsitu.app da aynı şekilde yanıt verir. Filtre değerleri kayıtlı … | Temel adres &lt;b&gt;{api}&lt;/b&gt;. Eski adres exsitu.app da aynı yanıtları verir. Filtre değerlerini kayıttaki … |
| `messages/tr.json:developersPage.arcs` | &lt;b&gt;Haritadaki yaylar.&lt;/b&gt; Köken yerleri ve oradan gelen eserleri elinde bulunduran kurumlar. … | &lt;b&gt;Haritadaki yaylar.&lt;/b&gt; Köken yerleri ve bu yerlerden gelen eserleri elinde bulunduran kurumlar. … |
| `messages/tr.json:developersPage.byCountry` | &lt;b&gt;Ülkeye ya da kuruma göre eserler.&lt;/b&gt; Sayfalı liste. Ülke ya da kurumdan biri zorunludur. | &lt;b&gt;Ülkeye ya da kuruma göre eserler.&lt;/b&gt; Sonuçlar sayfalar hâlinde döner. Ülke veya kurum belirtin. |
| `messages/tr.json:developersPage.search` | &lt;b&gt;Arama.&lt;/b&gt; Envanter numarasıyla ya da yer ve kurum alanlarındaki sözcüklerle. Başlıklar aranmaz. … | &lt;b&gt;Arama.&lt;/b&gt; Envanter numarasıyla ya da yer ve kurum alanlarındaki sözcüklerle arama yapılır. Başlıklar … |
| `messages/tr.json:developersPage.tools.search` | Eserleri envanter numarasına ya da yer sözcüklerine göre bulur. | Eserleri envanter numarasıyla veya yer adlarıyla bulur. |
| `messages/tr.json:developersPage.linkedIntro` | Her yanıtın adres başına tek bir gösterimi vardır. İçerik uzlaşması ve .json uzantısı yoktur. Yanıtlar … | Her adres tek bir gösterim sunar. İçerik müzakeresi (content negotiation) ve .json uzantısı … |
| `messages/tr.json:developersPage.linkedCollection` | &lt;b&gt;Linked Places GeoJSON, tek kurum.&lt;/b&gt; Önce kurum, sonra köken yerleri, en büyüğü başta. | &lt;b&gt;Linked Places GeoJSON, tek kurum.&lt;/b&gt; Önce kurum, ardından o kurumun koleksiyonundaki eserlerin köken … |
| `messages/tr.json:developersPage.rate` | MCP uç noktası bir adresten dakikada 300, toplamda dakikada 1.200 isteğe izin verir. REST uç noktaları … | MCP uç noktası bir adresten dakikada 300, toplamda dakikada 1.200 isteğe izin verir. REST uç noktaları … |
