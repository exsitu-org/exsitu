import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sources import scrape_vhmml as v  # noqa: E402

TABLE = json.loads((Path(v.__file__).parent / "vhmml_places.json").read_text(encoding="utf-8"))
LIBRARY = TABLE["libraries"]["Österreichische Nationalbibliothek"]


def record(**part):
    return {"id": 1, "PURL": "https://w3id.org/vhmml/readingRoom/view/1", "shelfMark": "Cod. 1", "parts": [part],
            "objectContributors": [{"type": "Former Owner", "contributor": {"name": "Owner, Secret"}}]}


class Mapping(unittest.TestCase):
    def mapped(self, r, page=None):
        return v.map_record(r, LIBRARY, v.origins(r)[0], TABLE, page)

    def test_town_keeps_its_former_name_and_raw_words(self):
        out = self.mapped(record(countryOfOrigin="Turkey", cityOfOrigin="Constantinople"))
        self.assertEqual((out["place_name"], out["place_name_normalized"], out["historical_name"]),
                         ("Constantinople, Turkey", "Istanbul", "Constantinople"))

    def test_uncertain_and_unplaced_stay_uncertain_and_at_the_country(self):
        out = self.mapped(record(countryOfOrigin="Serbia", cityOfOrigin="Karlovac", countryOfOriginUncertain=True))
        self.assertEqual((out["place_name"], out["place_name_normalized"], out["latitude"]), ("Karlovac, Serbia?", "Serbia?", None))

    def test_kashmir_is_kashmir(self):
        out = self.mapped(record(countryOfOrigin="India", regionOfOrigin="Kashmir"))
        self.assertEqual((out["country_en"], out["place_name_normalized"]), ("Kashmir", "Kashmir"))

    def test_western_or_garbled_origin_is_not_in_scope(self):
        for country in ("France", "Flanders", "190", ""):
            self.assertEqual(v.origins(record(countryOfOrigin=country)), [])

    def test_former_owner_never_appears(self):
        self.assertNotIn("Secret", json.dumps(self.mapped(record(countryOfOrigin="Yemen"))))

    def test_only_the_librarys_own_page_counts(self):
        r = record(countryOfOrigin="Yemen")
        r["externalBibliographyUrls"] = [{"url": "https://archive.org/details/x"}, {"url": "http://data.onb.ac.at/rec/AL1"}]
        self.assertEqual(v.own_pages(r, LIBRARY), ["http://data.onb.ac.at/rec/AL1"])

    def test_every_point_is_named_with_its_source(self):
        for place in [*TABLE["places"].values(), *TABLE["libraries"].values()]:
            self.assertTrue(place["point"])
            self.assertTrue(-60 < place["latitude"] < 75 and -180 <= place["longitude"] <= 180)

    def test_hmml_number_without_shelf_mark(self):
        self.assertEqual(v.hmml_number({"hmmlProjectNumber": "PCA 00001"}), "HMML PCA 00001")
        self.assertEqual(v.hmml_number({"hmmlProjectNumber": "HMML 00548"}), "HMML 00548")
        self.assertIsNone(v.hmml_number({}))

    def test_one_mark_for_fragments_of_different_places(self):
        row = lambda mark, country: {"institution_name": "L", "inventory_number": mark, "country_en": country, "object_date": None}
        rows = [(row("Frag.", "Egypt"), {"hmmlProjectNumber": "HMML 1"}), (row("Frag.", "Armenia"), {"hmmlProjectNumber": "HMML 2"}),
                (row("Cod. 1", "Egypt"), {"hmmlProjectNumber": "HMML 3"}), (row("Cod. 1", "Egypt"), {"hmmlProjectNumber": "HMML 4"})]
        v.split_shared_marks(rows)
        self.assertEqual([r["inventory_number"] for r, _ in rows], ["Frag. (HMML 1)", "Frag. (HMML 2)", "Cod. 1", "Cod. 1"])

if __name__ == "__main__":
    unittest.main()
