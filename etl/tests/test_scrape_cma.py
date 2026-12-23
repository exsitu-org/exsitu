import json
import unittest
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError

from sources import scrape_cma as cma

COUNTRIES = [("CN", "China", "AS"), ("IN", "India", "AS"), ("PK", "Pakistan", "AS"), ("KR", "South Korea", "AS"),
             ("KP", "North Korea", "AS"), ("NP", "Nepal", "AS"), ("IR", "Iran", "AS"), ("IQ", "Iraq", "AS"),
             ("GR", "Greece", "EU"), ("FR", "France", "EU"), ("US", "United States", "NA"), ("CA", "Canada", "NA"),
             ("EG", "Egypt", "AF"), ("SL", "Sierra Leone", "AF"), ("TR", "Turkey", "AS"), ("PS", "Palestine", "AS"),
             ("MX", "Mexico", "NA"), ("JP", "Japan", "AS"), ("KH", "Cambodia", "AS"), ("IT", "Italy", "EU")]
BY_CODE = {code: cma.Country(code, name, continent) for code, name, continent in COUNTRIES}
NAMES = {cma.name_key(c.label): c for c in BY_CODE.values()}
BY_CODE["ES"] = cma.Country("ES", "Spain", "EU")
NAMES[cma.name_key("Spain")] = BY_CODE["ES"]
NAMES |= {cma.name_key("America"): BY_CODE["US"]}
REVIEW = cma.Review()


def geo(name, code="PPL", lat=30.0, lon=100.0, admin1="01", id="1"):
    kind = "P" if code.startswith("PPL") else "A" if code.startswith("ADM") else "T"
    return cma.GeoName(id, name, lat, lon, kind, code, admin1)


def places(country, *found):
    result = {}
    for place in found:
        result.setdefault((country, cma.name_key(place.name)), {})[place.id] = place
    return result


def place(raw, found=None):
    return REVIEW.place(raw, NAMES, BY_CODE, found or {})


def record(**fields):
    return {"accession_number": "1950.1", "title": "Bowl", "culture": ["China, Suzhou"], "find_spot": None,
            "creation_date": "1700s", "creation_date_earliest": 1700, "creation_date_latest": 1799,
            "department": "Chinese Art", "collection": "China", "type": "Ceramic", "technique": "porcelain",
            "description": "", "creators": [], "creditline": "", "accession_date": "1950-01-01T00:00:00",
            "share_license_status": "CC0", "url": "https://clevelandart.org/art/1950.1",
            "image": "https://openaccess-cdn.clevelandart.org/1950.1/1950.1_web.jpg", **fields}


class PartsTest(unittest.TestCase):
    def test_dates_hedges_and_alternatives(self):
        parts = cma.parts_of("Iran, probably Kashan or Rayy(?), Seljuk period (1037-1194)")
        self.assertEqual([(p.text, p.uncertain) for p in parts],
                         [("Iran", False), ("Kashan", True), ("Rayy", True), ("Seljuk period", False)])
        self.assertIsNotNone(parts[1].group)
        self.assertEqual(parts[1].group, parts[2].group)

    def test_kingdom_of_a_town(self):
        self.assertEqual(cma.parts_of("Rajput Kingdom of Kota")[0].text, "Kota")


class PlaceTest(unittest.TestCase):
    def test_town_before_province_in_either_order(self):
        for raw in ("China, Fuzhou, Fujian Province", "China, Fujian province, Fuzhou"):
            self.assertEqual((place(raw).level, place(raw).label), ("settlement", "Fuzhou"))

    def test_hedge_becomes_a_question_mark(self):
        self.assertEqual(place("Egypt, probably Thebes").label, "Luxor?")
        self.assertEqual(place("Egypt, Thebes").former_name, "Thebes")

    def test_province_is_never_a_village(self):
        found = places("CN", geo("Guizhou", "PPL"))
        spot = place("China, Guizhou province", found)
        self.assertEqual((spot.level, spot.label), ("country", "China"))
        self.assertIn("not found", spot.issue)
        self.assertEqual(place("China, Guizhou province", places("CN", geo("Guizhou", "ADM1"))).level, "region")

    def test_homonyms_are_flagged(self):
        found = places("CN", geo("Newtown", lat=30, id="1"), geo("Newtown", lat=40, admin1="02", id="2"))
        spot = place("China, Newtown", found)
        self.assertEqual(spot.level, "country")
        self.assertEqual(len(spot.candidates), 2)

    def test_dynasty_is_no_place(self):
        self.assertEqual(REVIEW.lookups("China, Tang dynasty (618–907)", NAMES, BY_CODE), [])
        self.assertIsNone(place("China, Tang dynasty (618–907)").issue)

    def test_several_countries_have_no_point(self):
        for raw in ("Iran or Iraq", "Eastern India, Bihar. Painting: Nepal, Kathmandu",
                    "Korea, Joseon dynasty or China, Qing dynasty"):
            spot = place(raw)
            self.assertEqual((spot.level, spot.country, spot.point), ("unresolved", None, None), raw)

    def test_place_in_another_country_today(self):
        self.assertEqual(place("India, Lahore").country.code, "PK")
        self.assertEqual(place("India, Kashmir").country.label, "Kashmir")

    def test_building_goes_under_its_town(self):
        spot = place("Egypt, Thebes, Deir el-Bahari")
        self.assertEqual((spot.label, spot.precise_place), ("Luxor", "Deir el-Bahari"))

    def test_style_names_are_no_find_place(self):
        self.assertEqual(place("Cambodia, Angkor Wat").level, "country")

    def test_people_and_town_of_one_name(self):
        self.assertEqual(place("Sierra Leone, Mende or Bullom style").country.code, "SL")
        self.assertEqual(place("Greek, minted at Mende (Chalkidiki)").label, "Mende")


class ScopeTest(unittest.TestCase):
    def scope(self, raw, **fields):
        return cma.scope(record(culture=[raw], **fields), raw, REVIEW, NAMES)

    def test_europe_and_united_states(self):
        self.assertIn("European", self.scope("France", department="Textiles")[0])
        self.assertIn("United States", self.scope("America", department="Textiles")[0])
        self.assertEqual(self.scope("California, Pomo"), (None, "Pomo"))

    def test_collection_of_native_north_america_is_an_attribution_but_not_for_santos(self):
        native = "AA - Native North America"
        self.assertEqual(self.scope("California, Tulare", collection=native), (None, "collection: Native North America"))
        self.assertEqual(self.scope("Oceania, Polynesia, Hawaii, 20th century", department="Textiles"), (None, "Polynesia"))
        self.assertIsNotNone(self.scope("New Mexico", collection="AA - Native North America")[0])
        self.assertIsNotNone(self.scope("America, Native North American, Rio Grande Hispanic")[0])

    def test_islamic_spain_is_in_scope(self):
        self.assertEqual(self.scope("Spain, Granada, Nasrid period", department="Textiles"), (None, None))
        self.assertEqual(self.scope("Spain, Almeria", department="Textiles", collection="T - Islamic"), (None, None))
        self.assertIsNotNone(self.scope("Spain", department="Textiles", collection="T - Lace")[0])
        self.assertIsNotNone(self.scope("France", department="Islamic Art")[0])

    def test_greek_and_roman_are_in_scope(self):
        fields = {"department": "Greek and Roman Art", "collection": "GR - Greek"}
        self.assertEqual(self.scope("Greek, Attic", **fields), (None, None))

    def test_no_place_text_is_in_scope_except_unassigned_textiles(self):
        self.assertEqual(self.scope(""), (None, None))
        self.assertIsNotNone(self.scope("Unassigned", department="Textiles", collection="T - Lace")[0])
        self.assertIsNotNone(self.scope("", department="Photography")[0])


class HoldTest(unittest.TestCase):
    def hold(self, **fields):
        item = record(**fields)
        return cma.hold_reasons(item, cma.culture_text(item))

    def test_names_and_forgeries(self):
        self.assertEqual(self.hold(culture=["Mughal India, court of Akbar"]), [])
        self.assertIn("person", self.hold(culture=["Egypt, Giza, excavations of Example Person"])[0])
        self.assertEqual(self.hold(title="Mummy of a Cat"), [])
        self.assertEqual(self.hold(culture=["Egypt, New Kingdom or modern forgery"]), [])
        self.assertEqual(self.hold(culture=["Peru, modern, 20th century"], type="Forgery"), [])
        self.assertIn("forgery", self.hold(culture=["Egypt, Modern forgery"])[0])
        self.assertEqual(self.hold(culture=["China, Qianlong reign (1736-95)"]), [])


class OriginTextTest(unittest.TestCase):
    def test_excavator_is_cut_from_the_place(self):
        by_code = {country.code: country for country in NAMES.values()}
        item = record(culture=["Egypt, Giza, excavations of Example Person, 1901–2, Old Kingdom"])
        self.assertEqual(cma.origin_text(item, REVIEW, NAMES, by_code), "Egypt, Giza, Old Kingdom")


class RecordTest(unittest.TestCase):
    def mapped(self, **fields):
        item = record(**fields)
        raw = cma.culture_text(item)
        return cma.map_record(item, raw, place(raw), None)

    def test_museum_title_is_kept(self):
        self.assertEqual(self.mapped()["title"], "Bowl")
        self.assertEqual(self.mapped(title="Buddha Attended by Manjushri")["title"], "Buddha Attended by Manjushri")

    def test_title_with_a_name_or_empty_becomes_the_type(self):
        self.assertEqual(self.mapped(title="Landscape after Ni Zan", type="Painting")["title"], "Painting")
        self.assertEqual(self.mapped(title="Portrait of Zed Example", type="Painting",
                                     creators=[{"description": "Zed Example (Chinese)"}])["title"], "Painting")
        self.assertEqual(self.mapped(title=None)["title"], "Ceramic")

    def test_no_place_text_is_unlocated(self):
        row = self.mapped(culture=[])
        self.assertEqual([row[k] for k in ("place_name", "country_en", "latitude", "longitude")], [None] * 4)

    def test_no_names_in_mapped_fields(self):
        row = self.mapped(creators=[{"description": "Secret Maker (Chinese)"}], creditline="Gift of Secret Donor")
        self.assertNotIn("Secret", json.dumps(row))

    def test_year_only_when_the_number_agrees(self):
        self.assertEqual(self.mapped()["acquisition_year"], 1950)
        self.assertIsNone(self.mapped(accession_date="1949-12-31T00:00:00")["acquisition_year"])


class ReviewTableTest(unittest.TestCase):
    def test_every_point_has_a_source(self):
        data = json.loads(cma.REVIEW.read_text(encoding="utf-8"))
        for name, term in data["terms"].items():
            if "point" in term:
                self.assertTrue(term["source"] and term["label"] and term["level"], name)


class FetchTest(unittest.TestCase):
    def test_refusals_stop_the_run(self):
        for status in (403, 429):
            client = cma.Client()
            error = HTTPError("https://example.test", status, "no", {}, BytesIO(b""))
            with patch.object(client, "opener") as opener, patch.object(cma.time, "sleep"):
                opener.open.side_effect = error
                with self.assertRaises(cma.StopFetch):
                    client.get("https://example.test")
                self.assertEqual(opener.open.call_count, 1)



class PhotographTest(unittest.TestCase):
    def test_place_comes_from_the_title(self):
        spot = cma.photographed(REVIEW.photographs["2020.208"], BY_CODE)
        self.assertEqual((spot.label, spot.country.code, spot.level), ("Madurai", "IN", "settlement"))
        mapped = cma.map_record(record(culture=["England"], title="A Temple, Madurai"), "Madurai", spot, None, {"quote": "Madurai"})
        self.assertEqual((mapped["place_name"], mapped["country_en"]), ("Madurai", "India"))
        self.assertIn("from the title", mapped["geocoding_notes"])


if __name__ == "__main__":
    unittest.main()
