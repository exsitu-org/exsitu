import json
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path

from sources.fill_source_read_at import READ, collect, newest


class SourceReadAt(unittest.TestCase):
    def test_latest_reading_counts_and_bad_days_are_left_out(self):
        self.assertEqual(newest([("a", "2026-11-02"), ("a", "2026-10-01"), ("b", None), ("c", "yesterday"), ("", "2026-10-01")]),
                         {"a": "2026-11-02"})

    def test_only_pages_that_answered_are_collected(self):
        with tempfile.TemporaryDirectory() as tmp:
            log, out = Path(tmp) / "log.jsonl", Path(tmp) / "out.jsonl"
            log.write_text("".join(json.dumps(r) + "\n" for r in [
                {"url": "u1", "status": 200, "fetched": "2026-10-22"}, {"url": "u2", "status": 404, "fetched": "2026-10-22"}]))
            collect(Namespace(collect=out, louvre=None, wmw=log, smvk=None))
            self.assertEqual([json.loads(line) for line in out.read_text().splitlines()], [{"day": "2026-10-22", "links": ["u1"]}])

    def test_days_of_the_table_are_dates(self):
        self.assertTrue(all(newest([("x", day)]) for day, _ in READ))


if __name__ == "__main__":
    unittest.main()
