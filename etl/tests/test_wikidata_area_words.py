import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from wikidata.match_wikidata_sites_phase_c import area_word, same_area


class AreaWords(unittest.TestCase):
    def test_the_word_that_says_the_kind_of_area(self):
        self.assertEqual(area_word("Oaxaca (State)"), ("oaxaca", "state"))
        self.assertEqual(area_word("Oaxaca"), (None, None))

    def test_a_province_is_neither_a_district_nor_a_town(self):
        self.assertFalse(same_area("Trujillo Province", ["Trujillo district", ""], ["district of Peru"]))
        self.assertFalse(same_area("Oaxaca State", ["Oaxaca", ""], ["city"]))
        self.assertTrue(same_area("Oaxaca State", ["Oaxaca", ""], ["state of Mexico"]))
        self.assertFalse(same_area("Dubbo District", ["Dubbo", ""], ["electoral district of New South Wales"]))
        self.assertTrue(same_area("Cusco", ["Cusco", ""], ["city"]))

    def test_first_level_divisions_share_their_words(self):
        self.assertTrue(same_area("Cajamarca Region", ["Cajamarca Department"], ["department of Peru"], True))
        self.assertFalse(same_area("Trujillo Province", ["Trujillo district"], ["district of Peru"], False))
        self.assertFalse(same_area("Piura Province", ["Piura Department"], ["department of Peru"], True))


if __name__ == "__main__":
    unittest.main()
