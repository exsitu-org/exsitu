import csv
import json
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile

from sources import scrape_penn as penn


PAGE = """
<div id="maincontent">
  <section class="collections-object">
    <img itemprop="image" class="obj-image" src="/collections/assets/018T/188k/188037_800.jpg">
    <img src="/collections/assets/018T/188k/188036_150.jpg">
    {notice}
  </section>
  <div id="tab1" class="tab-panel"><table>
    <tr><td class="left">Object Number</td><td>12-34</td></tr>
    <tr><td class="left">Credit Line</td><td>Gift of Example Donor</td></tr>
    <tr><td class="left">Description</td><td>{description}</td></tr>
  </table></div>
  <div id="tab2" class="tab-panel"><table>
    <tr><td class="left">1991 - 1993</td><td>Exhibition title</td></tr>
  </table></div>
</div>
<footer>Notice for Collections Content</footer>
"""
URL = f"{penn.BASE}/collections/object/123"
AUSTRALIA = penn.Country("AU", "Australia", "2077456")
INDONESIA = penn.Country("ID", "Indonesia", "1643084")
SOUTH_AFRICA = penn.Country("ZA", "South Africa", "953987")
PORTLAND_VIC = penn.GeoName("20", "Portland", -38.3, 141.6, "P", "PPL", "07")
PORTLAND_NSW = penn.GeoName("30", "Portland", -33.4, 150, "P", "PPL", "02")


def source_row(**fields):
    return dict.fromkeys(penn.CSV_REQUIRED, "") | {
        "Record URL": URL, "identifier": "12-34", "curatorialSection": "Oceanian",
        **fields,
    }


class ParseTests(unittest.TestCase):
    def test_primary_image_and_detail_fields_only(self):
        page = penn.parse_page(PAGE.format(notice="", description="Basket"))
        self.assertEqual(page["image_url"], f"{penn.BASE}/collections/assets/018T/188k/188037_800.jpg")
        self.assertEqual(page["page_fields"], ["Credit Line", "Description", "Object Number"])
        self.assertEqual(page["review_reasons"], [])
        self.assertNotIn("Example Donor", json.dumps(page))

    def test_sensitive_notice_and_possible_remains(self):
        page = penn.parse_page(PAGE.format(notice='<aside class="content-warning">Warning</aside>',
                                           description="Includes human <em>teeth</em>."))
        self.assertTrue(page["image_found"])
        self.assertTrue(page["image_url"].endswith("188037_800.jpg"))
        self.assertIn("human teeth", page["review_words"])
        self.assertEqual(page["review_reasons"], ["record sensitivity notice", "possible human remains"])

    def test_ignores_placeholder_and_offsite_image(self):
        page = PAGE.format(notice="", description="Basket")
        page = page.replace('/collections/assets/018T/188k/188037_800.jpg',
                            '//example.org/collections/assets/018T/188k/188037_800.jpg')
        self.assertFalse(penn.parse_page(page)["image_found"])

    def test_unrecognized_page_and_bot_check_stop(self):
        with self.assertRaisesRegex(penn.StopFetch, "Bot check"):
            penn.parse_page("<title>Just a moment...</title>")
        with self.assertRaisesRegex(penn.SkipPage, "Unrecognized"):
            penn.parse_page("<title>Penn Museum</title>")

    def test_access_denials_stop_without_retry(self):
        for code in (403, 429):
            with self.subTest(code=code):
                client = penn.PennClient()
                failure = HTTPError(URL, code, "blocked", {}, BytesIO(b"blocked"))
                with patch.object(client.opener, "open", side_effect=failure) as request:
                    with self.assertRaisesRegex(penn.StopFetch, str(code)):
                        client.get(URL)
                    request.assert_called_once()
                    self.assertEqual(request.call_args.args[0].get_header("User-agent"), "Ex Situ")

    def test_network_errors_and_5xx_are_retried(self):
        client = penn.PennClient()
        answers = [penn.SkipPage("HTTP 503"), penn.SkipPage("timeout"), (200, "page")]
        with patch.object(client, "get_once", side_effect=answers), patch.object(penn.time, "sleep") as sleep:
            self.assertEqual(client.get(URL), (200, "page"))
            self.assertEqual([call.args[0] for call in sleep.call_args_list], [5, 15])
        for failure in (HTTPError(URL, 503, "down", {}, BytesIO(b"")), TimeoutError("slow")):
            with patch.object(client.opener, "open", side_effect=failure):
                with self.assertRaises(penn.SkipPage):
                    client.get_once(URL)

    def test_unreadable_pages_are_skipped_until_five_in_a_row(self):
        good = PAGE.format(notice="", description="Basket")
        urls = [f"{penn.BASE}/collections/object/{n}" for n in range(12)]
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder) / "cache.jsonl"
            pages = [(200, "odd")] * 4 + [(200, good)] + [(200, "odd")] * 5
            with patch.object(penn.PennClient, "get", side_effect=pages):
                with self.assertRaisesRegex(penn.StopFetch, "5 pages in a row"):
                    penn.fetch(urls, cache)
            self.assertEqual(list(penn.read_cache(cache)), [urls[4]])

    def test_debitage_is_left_out_of_the_full_fetch(self):
        rows = {"a": source_row(objectName="Debitage"), "b": source_row(objectName="Spear")}
        self.assertEqual(penn.selection(rows, True), ["b"])

    def test_scope_and_resumable_selection(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "records.csv"
            with path.open("w", newline="") as file:
                writer = csv.DictWriter(file, sorted(penn.CSV_REQUIRED))
                writer.writeheader()
                writer.writerow(source_row())
                writer.writerow(source_row(curatorialSection="Historic", **{"Record URL": "unused"}))
                writer.writerow(source_row(curatorialSection="European", **{"Record URL": "unused"}))
            rows = penn.phase_rows(path)
            self.assertEqual(penn.selection(rows, False), [URL])
            cache = Path(folder) / "cache.jsonl"
            cache.write_text(json.dumps({"url": URL, "status": 200}) + "\n" + '{"url":', encoding="utf-8")
            with patch.object(penn.PennClient, "get") as request:
                penn.fetch([URL], cache)
                request.assert_not_called()
            self.assertTrue(cache.read_bytes().endswith(b"\n"))


class PlaceTests(unittest.TestCase):
    countries = {c.label.casefold(): {c} for c in (
        AUSTRALIA, INDONESIA, SOUTH_AFRICA, penn.Country("SB", "Solomon Islands", "1"),
        penn.Country("PG", "Papua New Guinea", "2"), penn.Country("CD", "Democratic Republic of the Congo", "3"),
        penn.Country("PS", "Palestine", "4"))}
    review = penn.Review()

    def place(self, raw, *points):
        by_code = penn.countries_by_code(self.countries)
        places = {}
        for lookup in self.review.lookups(raw, self.countries, by_code):
            key = (lookup.country.code, penn.name_key(lookup.name))
            places[key] = {p.id: p for p in points if penn.name_key(p.name) == key[1]}
        return self.review.place(raw, self.countries, by_code, places)

    def test_region_above_tells_namesakes_apart(self):
        south = penn.GeoName("11", "New South Wales", -33, 146, "A", "ADM1", "02")
        placed = self.place(r"Australia,New South Wales,Portland\, New South Wales", south, PORTLAND_VIC, PORTLAND_NSW)
        self.assertEqual((placed.level, placed.point), ("settlement", (-33.4, 150)))

    def test_namesakes_fall_back_to_the_country_and_are_flagged(self):
        placed = self.place("Australia,Portland", PORTLAND_VIC, PORTLAND_NSW)
        self.assertEqual((placed.level, placed.label), ("country", "Australia"))
        self.assertIn("Portland", placed.issue)
        self.assertEqual(len(placed.candidates), 2)

    def test_deeper_place_takes_country_and_region_from_the_table(self):
        placed = self.place("Sumatra,Komering Agong")
        self.assertEqual((placed.country, placed.label), ("Indonesia", "Sumatra"))
        self.assertIn("Komering Agong", placed.issue)
        far = penn.GeoName("5", "Simabar", -8, 125, "P", "PPL")
        self.assertEqual(self.place("Sumatra,Simabar", far).label, "Sumatra")

    def test_present_day_border_and_uncertainty(self):
        placed = self.place("Solomon Islands,Bougainville (uncertain)")
        self.assertEqual((placed.country, placed.label), ("Papua New Guinea", "Bougainville?"))
        self.assertEqual(self.place("Indonesia (uncertain)").label, "Indonesia?")
        placed = self.place("Indonesia,Java (uncertain),Bali (uncertain)")
        self.assertEqual((placed.level, placed.label), ("country", "Indonesia"))
        placed = self.place("Solomon Islands,Buka Island (uncertain),Bougainville (uncertain)")
        self.assertEqual((placed.level, placed.label), ("country", "Papua New Guinea?"))

    def test_areas_of_several_countries_stay_unlocated(self):
        for raw in ("New Guinea", "Borneo", "Africa", "Samoa Islands", "", "Australia,Indonesia", "Palestine,Gaza"):
            placed = self.place(raw)
            self.assertEqual((placed.level, placed.country, placed.point), ("unresolved", None, None), raw)

    def test_province_never_becomes_a_village(self):
        village = penn.GeoName("6", "Kivu Province", -3, 28, "P", "PPL")
        self.assertEqual(self.place("Democratic Republic of the Congo,Kivu Province", village).level, "country")

    def test_mapped_record_keeps_raw_place_and_no_names(self):
        raw = "Indonesia,Batavia"
        row = source_row(placeName=raw, objectName="Pottery,Bowl", creator="Example Maker",
                         description="Collected by Example Collector", creditLine="Example Donor",
                         dateMade="1850-1900 CE", earlyDate="1850", lateDate="1900")
        mapped = penn.map_record(row, {"image_url": "image"}, self.place(raw))
        self.assertEqual((mapped["place_name"], mapped["city_en"], mapped["historical_name"]), (raw, "Jakarta", "Batavia"))
        self.assertEqual((mapped["title"], mapped["time"][0]["time_start"]), ("Pottery, Bowl", 1850))
        self.assertIn("Object 12-34. Courtesy of the Penn Museum.", mapped["image_rights"])
        self.assertNotIn("Example", json.dumps(mapped))
        self.assertIsNone(penn.map_record(row, {}, self.place(raw))["image_rights"])
        titled = source_row(placeName=raw, objectName="Book", title="Leaf\\, page")
        self.assertEqual(penn.map_record(titled, {}, self.place(raw))["title"], "Leaf, page")

    def test_accession_year_is_the_year_the_credit_line_ends_with(self):
        self.assertEqual(penn.accession_year("Purchased from Example Dealer, 1924"), 1924)
        self.assertIsNone(penn.accession_year("Received from Example Donor, pre-1998"))
        self.assertIsNone(penn.accession_year("Gift of Example Donor"))

    def test_labels_and_points_follow_existing_records(self):
        review = penn.Review()
        placed = penn.Placed("region or island", "Australia", "State of Queensland?", (-20.0, 145.0), "GeoNames")
        with patch.object(review, "source_place", return_value=placed):
            self.assertEqual(review.place("", {}, {}, {}).label, "Queensland?")
        placed = penn.Placed("settlement", "Nigeria", "Lagos", (6.45407, 3.39467), "GeoNames")
        with patch.object(review, "source_place", return_value=placed):
            self.assertEqual(review.place("", {}, {}, {}).point, (6.538, 3.352))

    def test_free_text_source_note_is_held_without_its_value(self):
        row = source_row(locus="Collected by Example Collector", siteName="Ifugao")
        self.assertEqual(penn.source_notes(row), (["siteName=Ifugao"], ["locus"]))

    def test_geonames_reads_exact_names_inside_the_country(self):
        with tempfile.TemporaryDirectory() as folder:
            zip_path = Path(folder) / "allcountries" / "allCountries.zip"
            zip_path.parent.mkdir()
            entries = [
                "20\tPortland\tPortland\t\t-38.3\t141.6\tP\tPPL\tAU\t\t07\t",
                "21\tPortland East\tPortland East\t\t-38.4\t141.7\tP\tPPL\tAU\t\t07\t",
                "22\tPortland\tPortland\t\t45.5\t-122.7\tP\tPPL\tUS\t\tOR\t",
            ]
            with ZipFile(zip_path, "w") as archive:
                archive.writestr("allCountries.txt", "\n".join(entries))
            places = penn.exact_places(Path(folder), [penn.Lookup(AUSTRALIA, "Portland")])
            self.assertEqual({key: list(found) for key, found in places.items()}, {("AU", "portland"): ["20"]})


if __name__ == "__main__":
    unittest.main()
