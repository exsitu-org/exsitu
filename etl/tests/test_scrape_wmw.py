import unittest
from unittest import mock

from sources import scrape_wmw

PAGE = ('<h1 class="online-collection__title h3">Jug</h1>'
        '<meta property="og:image" content="https://www.weltmuseumwien.at/pics/1/%s"/>')


class EmptyPages(unittest.TestCase):
    def read(self, *pages):
        with mock.patch.object(scrape_wmw, "get", side_effect=[(200, p) for p in pages]), \
             mock.patch.object(scrape_wmw, "pause"):
            return scrape_wmw.read_page("u")

    def test_an_empty_page_is_read_again(self):
        self.assertEqual(self.read("<html></html>", PAGE % "VO_1.jpg")["title"], "Jug")

    def test_a_page_that_stays_empty_is_not_a_record(self):
        rec = self.read("", "", "")
        self.assertEqual(rec["status"], 0)
        self.assertNotIn("title", rec)

    def test_the_no_image_drawing_is_not_a_picture(self):
        self.assertIsNone(scrape_wmw.parse_page(PAGE % "WMW_Platzhalter_Onlinesammlung.jpg")["image"])
        self.assertTrue(scrape_wmw.parse_page(PAGE % "VO_1.jpg")["image"].endswith("VO_1.jpg"))


if __name__ == "__main__":
    unittest.main()
