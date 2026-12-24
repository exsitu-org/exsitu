"""
region_points.py — One point per region that spans several present-day countries
(METHODOLOGY.md, "Origins"), shared by every collection that names it.

A record that names only a region ("Middle East", "Polynesien", "Caucasus") is drawn at
the region's point from GeoNames or Wikidata, labelled with the region's English name and
listed as a place of its own: country_en is the region's name, so the map's world view and
Places list show it like a country, without filing it under one. Where the source point lies on a city (Wikidata's East Africa is
Nairobi, its Korean Peninsula Seoul, its Tibet Lhasa) or off the region (its Polynesia
lies off Australia), GeoNames' region feature is used instead.

Continents get GeoNames' continent point; an empire gets its Wikidata point or, without
one, its longest-held capital. Records that name two places ("Egypt or Syria") get no point
here: split_origin_places.py draws them on the arc from each place.

Used by normalize_origin_points.py (the "region" pass) and by the scripts that unlocate
cultural areas (normalize_present_day_names.py, normalize_aic_origins.py), which leave
these regions alone.
"""

import sys
import os
ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)  # modules in etl/ itself and in its folders
from audit.audit_places import key

# English label → (lat, lon, source, country_en). country_en is set only for a region inside
# one country; any other region is its own top-level place (region_of gives its name).
REGIONS = {
    # Named geographically, not from Europe: the records' "Middle East" and "Near East"
    # (Wikidata's Near East point, Q48214, lies in the Sea of Galilee), and "Levant".
    "Southwest Asia and North Africa (SWANA)": (28.0, 45.0, "Wikidata Q7204 (Middle East)", None),
    "Eastern Mediterranean": (34.0, 36.0, "Wikidata Q81483 (Levant)", None),
    "Mediterranean": (35.0, 18.0, "Wikidata Q72499 (Mediterranean Basin)", None),
    "West Asia": (29.166667, 47.6, "Wikidata Q27293", None),
    "Arabian Peninsula": (23.0, 46.0, "Wikidata Q31945", None),
    "Caucasus": (42.75, 44.5, "Wikidata Q18869", None),
    "Balkans": (42.0, 22.0, "Wikidata Q23522", None),
    "Northern Europe": (57.0, 14.0, "Wikidata Q27479", None),
    "Central Asia": (45.3, 63.9, "Wikidata Q27275", None),
    "Turkestan": (39.365733, 67.955584, "Wikidata Q1315785", None),
    "South Asia": (26.9, 72.2, "Wikidata Q771405", None),
    "Southeast Asia": (12.0, 105.1, "Wikidata Q11708", None),
    "East Asia": (47.210278, 102.847778, "Wikidata Q27231", None),
    "Korea": (38.62545, 127.55127, "GeoNames 11494804 (Korean Peninsula)", None),
    # One site each, at the point the rows already on the map use. Kashmir is its own place
    # (normalize_origin_points.py, un_country).
    "Tibet": (29.8556443, 90.8749807, "the point of the Tibet rows on the map", "China"),
    "Kashmir": (34.5, 76.0, "Wikidata Q43100, as the Kashmir rows on the map", "Kashmir"),
    "Himalayas": (28.0, 84.0, "GeoNames 1252558", None),
    "Sub-Saharan Africa": (-10.0, 23.0, "Wikidata Q132959", None),
    "West Africa": (12.0, 3.0, "Wikidata Q4412", None),
    "East Africa": (-0.52734, 36.51855, "GeoNames 7729889 (Eastern Africa)", None),
    "Central Africa": (2.0, 21.0, "Wikidata Q27433", None),
    "North Africa": (30.440742, 9.681714, "Wikidata Q27381", None),
    "Southern Africa": (-25.879106, 23.097578, "Wikidata Q27394", None),
    "Maghreb": (30.0, 5.0, "Wikidata Q28227", None),
    "Sahara": (23.079722, 12.612222, "Wikidata Q6583", None),
    "Ruvuma River": (-10.47472, 40.43833, "GeoNames 1027917", None),
    "Red Sea": (22.0, 38.0, "Wikidata Q23406", None),
    "Indian Ocean": (-20.0, 80.0, "Wikidata Q1239", None),
    "Central America": (12.0, -86.0, "Wikidata Q27611", None),
    "Mesoamerica": (16.0, -93.0, "Wikidata Q13703", None),
    "Caribbean": (15.0, -73.0, "Wikidata Q664609", None),
    "Antilles": (18.2176, -67.8639, "Wikidata Q166131", None),
    "Andes": (-21.826, -66.698, "Wikidata Q5456", None),
    "Tierra del Fuego": (-54.0, -70.0, "Wikidata Q82601", None),
    "Polynesia": (-17.6859, -143.87695, "GeoNames 7729901", None),
    "Melanesia": (-7.44962, 157.71973, "GeoNames 7729899", None),
    "Micronesia": (12.0, 152.0, "Wikidata Q3359409", None),
    "Caroline Islands": (7.23579, 147.77573, "GeoNames 11185873", None),
    # Spans Samoa and American Samoa, so it is its own place.
    "Samoa Islands": (-14.0, -171.0, "Wikidata Q162126 (Samoan Islands)", None),
    "Torres Strait": (-9.833333, 142.5, "Wikidata Q179188", None),
    "Diomede Islands": (65.76687, -168.99445, "Wikidata Q204403", None),
    "Calchaquí Valleys": (-26.448539, -65.976446, "Wikidata Q525820", "Argentina"),
    "Northeast Africa": (9.5, 48.0, "Wikidata Q40556 (Horn of Africa)", None),
    "Maritime Southeast Asia": (-2.080582, 126.546887, "Wikidata Q208643 (Malay Archipelago)", None),
    "Gandhara": (33.756, 72.8291, "Wikidata Q213651", None),
    # Named by records of 2026-12-24 that had no country: regions across today's borders.
    "Phoenicia": (33.65, 35.72, "GeoNames 8504928 (Phoenicia)", None),
    "Indochina": (18.0, 101.0, "GeoNames 1579995 (Indochina)", None),
    "New Guinea": (-5.0, 140.0, "GeoNames 2082514 (New Guinea)", None),
    "Nubia": (18.98, 32.19, "GeoNames 350981 (Nubia)", None),
    "Thrace": (41.33, 26.75, "GeoNames 738770 (Thrace)", None),
    "Kurdistan": (37.0, 44.0, "GeoNames 126585 (Kurdistan)", None),
    "Borneo": (1.0, 114.0, "GeoNames 1648148 (Borneo)", None),
    "The Guianas": (4.0, -56.0, "GeoNames 3378539 (Guianas)", None),
    "African Great Lakes": (0.66, 33.73, "GeoNames 12217925 (Great Lakes Region)", None),
    "Persian Gulf": (27.0, 51.0, "GeoNames 235616 (Persian Gulf)", None),
    "Amu Darya": (43.67, 59.02, "GeoNames 601415 (Amu Darya)", None),
    "Amazonia": (-2.5, -60.0, "GeoNames 3407731 (Amazon Basin)", None),
    "Patagonia": (-44.0, -68.0, "GeoNames 3841798 (Patagonia)", None),
    "Lake Chad": (13.12, 14.45, "GeoNames 2346202 (Lake Chad)", None),
    "Lake Mweru": (-9.0, 28.75, "GeoNames 207523 (Lake Mweru)", None),
    "Lake Ohrid": (41.0, 20.75, "GeoNames 782150 (Lake Ohrid)", None),
    "Scandinavia": (63.0, 12.0, "GeoNames 2614165 (Scandinavia)", None),
    "Iberian Peninsula": (40.0, -5.0, "GeoNames 2267430 (Iberian Peninsula)", None),
    "Central Europe": (50.29, 15.19, "GeoNames 12217848 (Central Europe)", None),
    "Western Europe": (50.22, 7.43, "GeoNames 9408659 (Western Europe)", None),
    "Southern Europe": (41.34, -3.34, "GeoNames 9408658 (Southern Europe)", None),
    "Eastern Europe": (51.72703, 28.38867, "GeoNames 7729884", None),
    "Black Sea": (43.41, 34.3, "GeoNames 630673 (Black Sea)", None),
    "Rhodope Mountains": (41.5, 24.5, "GeoNames 734402 (Rhodope Mountains)", None),
    "Gallia Belgica": (49.26, 4.03, "GeoNames 8378500 (Gallia Belgica)", None),
    "Ubangi": (4.42, 21.0, "GeoNames 240448 (Oubangui)", None),
    "Nile": (15.60778, 32.49222, "GeoNames 380319 (the White Nile where it meets the Blue Nile)", None),
    "Euphrates": (35.16667, 40.28333, "GeoNames 170792 (Deir ez-Zor, on the middle Euphrates)", None),
    "Sudan (region)": (10.0, 20.0, "GeoNames 241855 (Sudan, the region south of the Sahara)", None),
    "Timor": (-8.83333, 126.0, "GeoNames 1623843 (Timor)", None),
    "Malay Peninsula": (4.03962, 102.12891, "GeoNames 8354616 (Malay Peninsula)", None),
    "Gran Chaco": (-23.0, -60.0, "GeoNames 3444449 (Gran Chaco)", None),
    "Arctic": (75.58494, -43.94531, "GeoNames 10941926 (Arctic)", None),
    "Congo Basin": (0.0, 20.0, "GeoNames 201357 (Congo Basin)", None),
    "Murghab River": (37.56, 61.88, "GeoNames 1149692 (Murgap)", None),
    "Ottoman Empire": (41.01, 28.96, "capital Istanbul 1453–1922", None),
    "Southern Netherlands": (50.85, 4.35, "capital Brussels", None),
    "Brabant": (50.85, 4.35, "capital of the duchy, Brussels", None),
    # Continents: GeoNames continent features.
    "Africa": (7.1881, 21.09375, "GeoNames 6255146", None),
    "Asia": (29.84064, 89.29688, "GeoNames 6255147", None),
    "Europe": (48.69096, 9.14062, "GeoNames 6255148", None),
    "North America": (46.07323, -100.54688, "GeoNames 6255149", None),
    "South America": (-14.60485, -57.65625, "GeoNames 6255150", None),
    "Oceania": (-18.31281, 138.51562, "GeoNames 6255151", None),
    "Americas": (19.0, -96.0, "Wikidata Q828", None),
    # Empires and kingdoms: Wikidata point, else the longest-held capital.
    "Mughal Empire": (28.66, 77.23, "Wikidata Q33296: capital Shahjahanabad 1648–1857 (Q3242297)", None),
    "Roman Empire": (41.9, 12.5, "Wikidata Q2277", None),
    "Byzantine Empire": (41.01, 28.96, "capital Constantinople", None),
    "Guge": (31.481944, 79.800278, "Wikidata Q1193554", "China"),
}

# Other names in the records (German, variants) → English label.
ALIASES = {
    "middle east": "Southwest Asia and North Africa (SWANA)",
    "near east": "Southwest Asia and North Africa (SWANA)",
    "mittlerer orient": "Southwest Asia and North Africa (SWANA)",
    "vorderer orient": "Southwest Asia and North Africa (SWANA)",
    "naher osten": "Southwest Asia and North Africa (SWANA)",
    "swana": "Southwest Asia and North Africa (SWANA)",
    # The Met's term for Arabia, Iraq, Syria, Iran and Egypt; geocoded to the Kaaba in Mecca.
    "central islamic lands": "Southwest Asia and North Africa (SWANA)",
    "levant": "Eastern Mediterranean",
    "levante": "Eastern Mediterranean",
    "mediterranean region": "Mediterranean",
    "ancient mediterranean": "Mediterranean",
    "eastern mediterranean region": "Eastern Mediterranean",
    "western asia": "West Asia",
    "westasien": "West Asia",
    "westasien unbestimmt": "West Asia",
    "kaukasus": "Caucasus",
    "balkan peninsula": "Balkans",
    "nordeuropa": "Northern Europe",
    "zentralasien": "Central Asia",
    "west-turkestan": "Turkestan",
    "sudasien": "South Asia",
    "sudostasien": "Southeast Asia",
    "ostasien": "East Asia",
    "himalaya": "Himalayas",
    "afrika sudlich der sahara": "Sub-Saharan Africa",
    "west-afrika": "West Africa",
    "western africa": "West Africa",
    "ost-afrika": "East Africa",
    "zentral-afrika": "Central Africa",
    "nordafrika": "North Africa",
    "nordafrika unbestimmt": "North Africa",
    "sud-afrika": "Southern Africa",
    "rovuma": "Ruvuma River",
    "rotes meer": "Red Sea",
    "indischer ozean": "Indian Ocean",
    "mittelamerika": "Central America",
    "karibik": "Caribbean",
    "antillen": "Antilles",
    "andean region": "Andes",
    "andengebiet": "Andes",
    "feuerland": "Tierra del Fuego",
    "polynesien": "Polynesia",
    "melanesien": "Melanesia",
    "mikronesien": "Micronesia",
    "micronesia region": "Micronesia",
    "karolinen": "Caroline Islands",
    "samoa inseln": "Samoa Islands",
    "australia or papua new guinea, torres strait": "Torres Strait",
    "diomedes-inseln": "Diomede Islands",
    "calchaquigebiet": "Calchaquí Valleys",
    "nordost-afrika": "Northeast Africa",
    "nordwestafrika": "Maghreb",
    "northwest africa": "Maghreb",
    "sub-saharan (west) africa": "West Africa",
    "insulares sudostasien": "Maritime Southeast Asia",
    "kushan empire (in gandharan region)": "Gandhara",
    "western guge kingdom (in present-day tibet)": "Guge",
    "afrika": "Africa",
    "asien": "Asia",
    "europa": "Europe",
    "nordamerika": "North America",
    "sudamerika": "South America",
    "ozeanien": "Oceania",
    "amerika": "Americas",
    "mughal empire": "Mughal Empire",
}
# Rows of these regions that a collection filed under one country move too: Korea before 1945
# lies in both present-day Koreas.
WHOLE = {"Korea"}

_BY_KEY = {key(name): name for name in REGIONS}
_BY_KEY.update(ALIASES)


def region_of(name):
    """(label, lat, lon, source, country) for a region name, else None. An uncertain
    attribution keeps its mark: "Tibet (?)" → "Tibet?"."""
    if not name:
        return None
    text, hedged = name.strip(), False
    for mark in ("(?)", "?"):
        if text.endswith(mark):
            text, hedged = text[: -len(mark)].strip(), True
            break
    found = _BY_KEY.get(key(text))
    if not found:
        return None
    lat, lon, source, country = REGIONS[found]
    return (found + ("?" if hedged else ""), lat, lon, source, country or found)
