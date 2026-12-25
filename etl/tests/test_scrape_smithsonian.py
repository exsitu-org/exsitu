import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile

from sources import scrape_smithsonian as si

COUNTRIES = [("JP", "JPN", "Japan", "AS"), ("CN", "CHN", "China", "AS"), ("US", "USA", "United States", "NA"),
             ("GE", "GEO", "Georgia", "AS"), ("IN", "IND", "India", "AS"), ("IR", "IRN", "Iran", "AS"),
             ("FR", "FRA", "France", "EU"), ("IT", "ITA", "Italy", "EU"), ("GR", "GRC", "Greece", "EU"),
             ("IL", "ISR", "Israel", "AS"), ("PS", "PSE", "Palestine", "AS"), ("MM", "MMR", "Myanmar", "AS"),
             ("LK", "LKA", "Sri Lanka", "AS"), ("TH", "THA", "Thailand", "AS"), ("GB", "GBR", "United Kingdom", "EU"),
             ("NL", "NLD", "Netherlands", "EU"), ("TR", "TUR", "Turkey", "AS"), ("CO", "COL", "Colombia", "SA")]
# id, name, alternates, latitude, longitude, class, code, country, admin1, population
PLACES = [("1", "Aichi", "", 35.2, 136.9, "A", "ADM1", "JP", "01", 7000000),
          ("2", "Seto", "", 35.23, 137.1, "P", "PPLA2", "JP", "01", 130000),
          ("3", "Seto", "", 33.0, 131.0, "P", "PPL", "JP", "09", 0),
          ("4", "Henan", "", 34.0, 113.7, "A", "ADM1", "CN", "09", 0),
          ("5", "Henan", "", 22.0, 110.0, "P", "PPL", "CN", "30", 900000),
          ("6", "Basi", "Mewar", 24.9, 74.8, "P", "PPL", "IN", "24", 20000),
          ("7", "Rampur", "", 28.8, 79.0, "P", "PPL", "IN", "36", 0),
          ("8", "Rampur", "", 31.4, 77.6, "P", "PPL", "IN", "11", 0)]
REVIEW = {
    "terms": {"Old Town": {"cc": "CO", "label": "New Town", "point": [4.0, -74.0], "level": "settlement",
                           "source": "GeoNames 9", "former_name": "Old Town"},
              "Delhi": {"cc": "IN", "label": "Delhi", "point": [28.6, 77.2], "level": "settlement", "source": "GeoNames 10"}},
    "texts": {"Palestine (present-day Israel)": {"hold": si.TERRITORIAL},
              "Gandbara, India": {"unlocated": "a historical region of several countries"}},
    "broad": {"Central Asia": "outside", "Korea": "outside", "Rome": "home", "Asia": "outside"},
    "cultures": ["Chinese"], "attributions": {"x_1": {"quote": "made by an enslaved woman"}},
    "country_points": {"Japan": [35, 136], "China": [35, 105], "India": [22, 78], "Colombia": [4, -73], "Iran": [32, 54]},
}


def record(place=(), unit="chndm", title="Bowl", date=None, media=None, **groups):
    text = {"place": [{"label": label, "content": value} for label, value in place], **groups}
    if date:
        text["date"] = [{"label": "Date", "content": date}]
    return {"type": "edanmdm", "content": {
        "freetext": text, "indexedStructured": {},
        "descriptiveNonRepeating": {
            "record_ID": "x_1", "guid": "http://n2t.net/ark:/65665/abc", "record_link": "https://asia.si.edu/object/F1/",
            "title": {"content": title}, "online_media": {"media": media or []}}}}


def notes(label, text):
    return {"notes": [{"label": label, "content": text}]}


class WithGazetteer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.gazetteer = Path(folder.name)
        rows = ["\t".join([code, iso3, "", "", name, "", "", "", continent]) for code, iso3, name, continent in COUNTRIES]
        # The map's other territories, so that every alias finds its country.
        (cls.gazetteer / "countryInfo.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
        (cls.gazetteer / "allcountries").mkdir()
        lines = ["\t".join(map(str, (gid, name, name, alt, lat, lon, fclass, fcode, cc, "", admin1, "", "", "", pop, "", "", "", "")))
                 for gid, name, alt, lat, lon, fclass, fcode, cc, admin1, pop in PLACES]
        with ZipFile(cls.gazetteer / "allcountries" / "allCountries.zip", "w") as archive:
            archive.writestr("allCountries.txt", "\n".join(lines) + "\n")

    def setUp(self):
        self.resolver = si.Resolver(self.gazetteer, REVIEW)

    def place(self, *raws, hedged=False):
        self.resolver.load(self.gazetteer, raws)
        return self.resolver.place(list(raws), hedged)


class PlaceTests(WithGazetteer):
    def test_town_inside_the_named_region(self):
        placed = self.place("Seto, Aichi prefecture, Japan")
        self.assertEqual((placed.level, placed.label, placed.point), ("settlement", "Seto", (35.23, 137.1)))

    def test_region_never_becomes_a_village(self):
        placed = self.place("Henan province, China")
        self.assertEqual((placed.level, placed.point), ("region", (34.0, 113.7)))
        placed = self.place("Mewar, India")                     # only an alternate name of a village
        self.assertEqual((placed.level, placed.label), ("country", "India"))
        self.assertIn("not found: Mewar", placed.issue)

    def test_homonyms_stay_at_country_level(self):
        placed = self.place("Rampur, India")
        self.assertEqual((placed.level, placed.point), ("country", (22, 78)))
        self.assertTrue(placed.issue)

    def test_doubt_gets_a_question_mark(self):
        for raw in ("probably Seto, Aichi prefecture, Japan", "Seto, possibly Aichi prefecture, Japan"):
            self.assertEqual(self.place(raw).label, "Seto?")
        self.assertEqual(self.place("Japan", hedged=True).label, "Japan?")

    def test_several_countries_get_no_point(self):
        for raw in ("India or Iran", "Central Asia or Turkey", "Korea", "Gandbara, India"):
            placed = self.place(raw)
            self.assertEqual((placed.level, placed.country, placed.point), ("unresolved", None, None), raw)
        self.assertEqual(self.place("China", "Japan").level, "unresolved")

    def test_reviewed_place_keeps_the_former_name(self):
        placed = self.place("Old Town, Colombia")
        self.assertEqual((placed.label, placed.former_name), ("New Town", "Old Town"))
        self.assertEqual(self.place("Persia").former_name, "Persia")

    def test_reviewed_name_counts_only_in_its_country(self):
        self.assertFalse(self.resolver.outside("Delhi, Louisiana, United States"))
        self.assertEqual(self.resolver.read("Delhi, Louisiana, United States").codes, {"US"})

    def test_us_state_is_not_the_country_georgia(self):
        self.assertFalse(self.resolver.outside("Macon, Georgia, United States"))
        self.assertTrue(self.resolver.outside("Georgia"))

    def test_buyer_is_not_the_place(self):
        placed = self.place("China (for European market)")
        self.assertEqual((placed.country, placed.issue), ("China", None))

    def test_territorial_values_are_held(self):
        for raw in ("Israel", "Palestine", "Jerusalem, Israel/Palestine", "Palestine (present-day Israel)"):
            self.assertTrue(self.resolver.outside(raw), raw)
            self.assertEqual(self.place(raw).issue, si.TERRITORIAL, raw)
        self.assertEqual(self.place("Japan", "Israel").issue, si.TERRITORIAL)


class ScopeTests(WithGazetteer):
    def scope(self, rec, unit="chndm"):
        return si.scope(rec, unit, self.resolver)[0]

    def test_only_made_or_found_counts(self):
        self.assertEqual(self.scope(record([("made in", "Japan")])), "map")
        for label in ("Place", "place depicted", "published in", "used in"):
            self.assertEqual(self.scope(record([(label, "Japan")])), "review", label)
        self.assertEqual(self.scope(record([("made in", "Paris, France")])), "out")
        self.assertEqual(self.scope(record()), "review")

    def test_ancient_artifacts_from_italy(self):
        self.assertEqual(self.scope(record([("made in", "Italy")], date="1st century BC")), "map")
        self.assertEqual(self.scope(record([("made in", "Italy")], date="ca. 1750")), "out")

    def test_us_origin_needs_the_museums_words_on_the_maker(self):
        place = [("Place made", "Macon, Georgia, United States")]
        self.assertEqual(self.scope(record(place), "nmaahc"), "review")
        said = record(place, **notes("Description", "A quilt made by an enslaved woman."))
        self.assertEqual(self.scope(said, "nmaahc"), "map")

    def test_captured_counts_for_photographs_only(self):
        place = [("Place captured", "Japan")]
        self.assertEqual(self.scope(record(place, objectType=[{"label": "Type", "content": "Letters"}]), "nmaahc"), "review")
        self.assertEqual(self.scope(record(place, objectType=[{"label": "Type", "content": "Photographs"}]), "nmaahc"), "map")

    def test_asian_art_without_a_place_is_unlocated(self):
        rec = record()
        rec["content"]["indexedStructured"]["culture"] = ["Chinese"]
        self.assertEqual(self.scope(rec, "fsg"), "map")


class RecordTests(WithGazetteer):
    def test_title_with_a_persons_name_is_replaced(self):
        kind = [{"label": "Type", "content": "drawing"}]
        maker = [{"label": "Artist", "content": "Jane Example, American, 1800-1880"}]
        self.assertEqual(si.title_of(record(title="Example's Garden", objectType=kind, name=maker)), ("Drawing", True))
        self.assertEqual(si.title_of(record(title="Tea <i>bowl</i>", objectType=kind, name=maker)), ("Tea bowl", False))

    def test_human_remains_are_held(self):
        self.assertTrue(si.remains_reasons(record(**notes("Description", "Cup made from a human skull"))))
        self.assertFalse(si.remains_reasons(record(**notes("Provenance", "Found with a mummy"))))

    def test_mapped_record(self):
        media = [{"idsId": "ABC", "usage": {"access": "CC0"}, "type": "Images"}]
        rec = record([("made in", "Japan")], title="Bowl", date="ca. 1850", media=media,
                     name=[{"label": "Donor", "content": "Jane Example"}],
                     identifier=[{"label": "Accession Number", "content": "1914-1-2"}])
        mapped = si.map_record(rec, "chndm", self.place("Japan"), ["Japan"])
        self.assertEqual((mapped["title"], mapped["country_en"], mapped["place_name"]), ("Bowl", "Japan", "Japan"))
        self.assertEqual(mapped["source_link"], "http://n2t.net/ark:/65665/abc")
        self.assertIn("ids.si.edu", mapped["img_url"])
        self.assertNotIn("Example", str(mapped))
        self.assertEqual(si.source_link(rec, "fsg"), "https://asia.si.edu/object/F1/")

    def test_image_without_cc0_is_not_used(self):
        self.assertIsNone(si.image_url([{"idsId": "ABC", "usage": {"access": "Usage conditions apply"}, "type": "Images"}]))

    def test_western_maker_is_listed_by_nationality(self):
        makers = [{"label": "Artist", "content": "Jane Example, American, 1800-1880"}, {"label": "Donor", "content": "French Example"}]
        self.assertEqual(si.western_maker(record(name=makers)), ["American"])
        self.assertEqual(si.western_maker(record(name=[{"label": "Artist", "content": "A B, Native American"}])), [])


class FetchTests(unittest.TestCase):
    def test_refusal_stops_at_once(self):
        for code in (403, 429):
            with patch.object(si, "urlopen", side_effect=HTTPError("u", code, "no", {}, None)) as opened, \
                    patch.object(si.time, "sleep"), self.assertRaises(si.StopFetch):
                si.get("https://example.org/00.txt")
            self.assertEqual(opened.call_count, 1)


if __name__ == "__main__":
    unittest.main()
