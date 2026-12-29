import unittest
from types import SimpleNamespace

from sources import scrape_mqb as mqb
from sources.scrape_mqb import Place, Point, Resolver, choose, map_record, read_name, term_paths, unit_name


def point(id, name, lat, lon, cls="P", code="PPL", admin1="", admin2="", population=0):
    return Point(id, name, lat, lon, cls, code, admin1, admin2, population)


class Paths(unittest.TestCase):
    def test_brackets_say_what_a_name_is(self):
        self.assertEqual((read_name("Mopti (région)").bare, read_name("Mopti (région)").kind), ("Mopti", "admin"))
        self.assertEqual(read_name("Salomon, îles").bare, "Salomon")
        self.assertEqual(read_name("Englefield (île)").spot, "Englefield Island")
        self.assertEqual(read_name("Alger (environs de)").spot, "near Alger")

    def test_wider_term_of_the_same_path_is_dropped(self):
        record = {"Toponyme": [{"TermPath": "Mali < Afrique"}, {"TermPath": "Gao < Mali < Afrique"}]}
        self.assertEqual(term_paths(record), ["Gao < Mali < Afrique"])

    def test_one_term_for_two_countries(self):
        record = {"Toponyme": {"TermPath": "Côte d'Ivoire-Ghana < Géographie physique et culturelle < Afrique"}}
        self.assertEqual(term_paths(record), ["Côte d'Ivoire", "Ghana"])


class Picking(unittest.TestCase):
    pick = staticmethod(lambda raw, found, inner=False: Resolver.pick(Resolver, read_name(raw), found, inner))

    def test_homonyms_far_apart_are_not_guessed(self):
        a, b = point("1", "San Pablo", 1, 1), point("2", "San Pablo", 5, 5)
        self.assertIsNone(self.pick("San Pablo", [a, b]))
        self.assertEqual(self.pick("San Pablo", [a]), a)

    def test_a_river_has_no_point(self):
        self.assertIsNone(self.pick("Bali (rivière)", [point("1", "Bali", 1, 1)]))

    def test_an_island_is_not_a_town(self):
        town, island = point("1", "Santa Cruz", 1, 1, population=90000), point("2", "Santa Cruz", 4, 4, "T", "ISL")
        self.assertEqual(self.pick("Santa Cruz (île)", [town, island]), island)

    def test_units_without_a_border_check_by_distance(self):
        unit = point("9", "Mopti", 14.5, -4, "A", "ADM1", "04")
        self.assertTrue(Resolver.inside(point("1", "X", 14, -4, admin1="04"), unit))
        self.assertFalse(Resolver.inside(point("1", "X", 14, -4, admin1="05"), unit))
        self.assertTrue(Resolver.inside(point("1", "X", 14, -4, admin1="05"), unit, changed=True))

    def test_unit_names(self):
        self.assertEqual(unit_name("Mopti Region"), "Mopti")
        self.assertEqual(unit_name("South Region"), "South Region")
        self.assertEqual(unit_name("Provincia del Azuay"), "Azuay")


class Records(unittest.TestCase):
    chad = Place("country", "Chad", label="Chad", latitude=15.0, longitude=19.0)
    cameroon = Place("country", "Cameroon", label="Cameroon", latitude=6.0, longitude=12.5)
    town = Place("settlement", "Chad", label="Sarh", latitude=9.1, longitude=18.4, code="PPLA")
    sahara = Place("region", "Sahara", label="Sahara", latitude=23.0, longitude=12.6)

    def test_a_country_gives_way_to_a_place_in_it(self):
        self.assertEqual(choose([self.chad, self.town, self.sahara]), [self.town])

    def test_mountains_and_their_country_do_not_drop_each_other(self):
        morocco = Place("country", "Morocco", label="Morocco", spot="Pre-Sahara", latitude=31.8, longitude=-7.1)
        atlas = Place("area", "Morocco", label="Anti-Atlas", latitude=30.0, longitude=-8.5, code="MTS")
        self.assertEqual(choose([morocco, atlas]), [atlas])

    def test_two_countries_are_both_kept(self):
        self.assertEqual(choose([self.chad, self.cameroon]), [self.chad, self.cameroon])

    def record(self, **changes):
        return {"ObjectNumber": "71.1930.1.1", "Classification": "Sculpture", "Department": "Afrique",
                "Toponyme": [{"TermPath": "a"}, {"TermPath": "b"}], "Image": {"image2": "x.jpg"},
                "Title": [{"TitleType": "Appellation", "Title": "Masque"}], "Dated": "avant 1930",
                "DateBegin": "1880", "DateEnd": "1930", "ObjAccession": {"InitDate": "03/02/1930"}, **changes}

    def test_no_picture_and_every_place(self):
        places = {"a": self.chad, "b": self.cameroon}
        out, reason = map_record(self.record(), SimpleNamespace(resolve=places.get))
        self.assertIsNone(reason)
        self.assertIsNone(out["img_url"])
        self.assertIsNone(out["country_en"])
        self.assertEqual([o["country_en"] for o in out["_origins"]], ["Chad", "Cameroon"])
        self.assertEqual((out["acquisition_year"], out["object_date"]), (1930, "avant 1930"))
        self.assertNotIn("x.jpg", str(out))

    def test_left_out(self):
        self.assertTrue(mqb.left_out(self.record(Classification="Moulage")))
        self.assertTrue(mqb.left_out(self.record(Department=mqb.EUROPEAN_WORKS, Classification="Peinture")))
        self.assertIsNone(mqb.left_out(self.record()))


if __name__ == "__main__":
    unittest.main()
