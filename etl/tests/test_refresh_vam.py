import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from sources.refresh_vam import IMAGE, QUERY_LIMIT, batches, changes

ROW = {"title": "Cup", "inventory_number": "556-1889", "img_url": IMAGE.format("A1")}
RECORD = {"_primaryTitle": "", "objectType": "Cup", "accessionNumber": "556-1889", "_primaryImageId": "A1", "_warningTypes": []}


class RefreshTests(unittest.TestCase):
    def test_same_record_changes_nothing(self):
        self.assertEqual(changes(ROW, RECORD), {})

    def test_changed_fields(self):
        self.assertEqual(changes(ROW, {**RECORD, "_primaryTitle": "Tea  cup ", "_primaryImageId": "B2"}),
                         {"title": "Tea cup", "img_url": IMAGE.format("B2")})
        self.assertEqual(changes(ROW, {**RECORD, "_primaryImageId": ""}), {"img_url": None})

    def test_maker(self):
        def maker(name, role=""):
            return changes(ROW, {**RECORD, "_primaryMaker": {"name": name, "association": role}})
        self.assertEqual(maker("Goldblatt, David", "photographer"), {"maker": "Goldblatt, David"})
        self.assertEqual(maker("Seifū Yohei III", "workshop of"), {"maker": "Workshop of Seifū Yohei III"})
        for name, role in (("Unknown", "maker"), ("Kangxi", "Emperor"), ("Suwaraya Mohei", "publisher")):
            self.assertEqual(maker(name, role), {})
        self.assertEqual(changes({**ROW, "maker": "X"}, RECORD), {"maker": None})

    def test_empty_answers_never_clear_title_or_number(self):
        self.assertEqual(changes(ROW, {**RECORD, "objectType": "", "accessionNumber": None}), {})

    def test_new_image_with_a_warning_is_left_out(self):
        bare = {**ROW, "img_url": None}
        self.assertEqual(changes(bare, RECORD), {"img_url": IMAGE.format("A1")})
        self.assertEqual(changes(bare, {**RECORD, "_warningTypes": ["x"]}), {})

    def test_batches_fit_the_query(self):
        numbers = [f"O{n}" for n in range(1000000, 1000040)]
        groups = list(batches(numbers))
        self.assertEqual([n for g in groups for n in g], numbers)
        self.assertTrue(all(len(" | ".join(g)) <= QUERY_LIMIT for g in groups))


if __name__ == "__main__":
    unittest.main()
