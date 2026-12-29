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


class AmericanTests(unittest.TestCase):
    review = penn.AmericanReview()
    countries = review.add_countries({c.label.casefold(): {c} for c in (
        penn.Country("US", "United States", "1"), penn.Country("MX", "Mexico", "2"), penn.Country("PE", "Peru", "3"),
        penn.Country("BZ", "Belize", "4"), penn.Country("CA", "Canada", "5"), penn.Country("GT", "Guatemala", "6"),
        penn.Country("PA", "Panama", "7"), penn.Country("VI", "United States Virgin Islands", "8"),
        penn.Country("GY", "Guyana", "9"), penn.Country("SR", "Suriname", "10"), penn.Country("BR", "Brazil", "11"))})
    rules = penn.AmericanRules(review.table)

    def place(self, raw, *points):
        by_code = penn.countries_by_code(self.countries)
        places = {}
        for lookup in self.review.lookups(raw, self.countries, by_code):
            key = (lookup.country.code, penn.name_key(lookup.name))
            places[key] = {p.id: p for p in points if penn.name_key(p.name) == key[1]}
        return self.review.place(raw, self.countries, by_code, places)

    @staticmethod
    def town(gid, name, lat, lon, state, population=1000, code="PPL"):
        return penn.GeoName(gid, name, lat, lon, "A" if code.startswith("ADM") else "P", code, state, "", population)

    def reasons(self, country="United States", **fields):
        return self.rules.reasons(source_row(curatorialSection="American", **fields), country)

    def test_former_country_names(self):
        for raw, country in {"British Honduras": "Belize", "Danish West Indies": "United States Virgin Islands",
                             "British Guiana": "Guyana", "Dutch Guiana": "Suriname", "Canal Zone": "Panama"}.items():
            self.assertEqual(self.place(raw).country, country, raw)

    def test_state_in_the_path_tells_namesakes_apart(self):
        ohio, texas = self.town("1", "Lima", 40.74, -84.1, "OH"), self.town("2", "Lima", 30, -97, "TX")
        self.assertEqual(self.place("United States of America,Ohio,Lima", ohio, texas).point, (40.74, -84.1))
        placed = self.place("United States of America,Lima", ohio, texas)
        self.assertEqual((placed.level, placed.label), ("country", "United States"))
        self.assertIn("Lima", placed.issue)

    def test_one_us_town_without_a_state_is_not_enough(self):
        placed = self.place("United States of America,Lima", self.town("1", "Lima", 40.74, -84.1, "OH"))
        self.assertEqual(placed.level, "country")

    def test_state_department_or_county_never_becomes_a_town(self):
        placed = self.place("Mexico,Oaxaca (State)", self.town("3", "Oaxaca", 17.06, -96.72, "20", 250000))
        self.assertEqual(placed.level, "region or island")
        placed = self.place("United States of America,Ohio,Ross County", self.town("4", "Ross County", 39, -83, "OH"))
        self.assertEqual((placed.level, placed.label), ("region or island", "Ohio"))
        self.assertIn("Ross County", placed.issue)

    def test_unknown_site_goes_to_its_state_and_is_flagged(self):
        placed = self.place("United States of America,Alaska,No Such Site")
        self.assertEqual((placed.level, placed.label), ("region or island", "Alaska"))
        self.assertIn("No Such Site", placed.issue)

    def test_a_region_across_borders_is_a_place_of_its_own(self):
        placed = self.place("Great Plains (uncertain Plain)")
        self.assertEqual((placed.country, placed.label), ("North America", "Great Plains?"))

    def test_areas_of_several_countries_stay_unlocated(self):
        for raw in ("", "North America", "South America", "Mexico,Guatemala"):
            placed = self.place(raw)
            self.assertEqual((placed.level, placed.country, placed.point), ("unresolved", None, None), raw)

    def test_every_reviewed_country_has_a_point(self):
        names = {c.label for found in self.countries.values() for c in found}
        self.assertEqual(names - set(self.review.country_points), set())

    def test_far_apart_namesakes_get_their_state(self):
        placed = {n: penn.Placed("settlement", "United States", "Camden", point, region=region)
                  for n, point, region in (("a", (39.9, -75.1), "US.NJ"), ("b", (34.2, -80.6), "US.SC"))}
        penn.name_states(placed, self.review.regions)
        self.assertEqual([p.label for p in placed.values()], ["Camden, New Jersey", "Camden, South Carolina"])
        mapped = penn.map_record(source_row(placeName="a"), {}, placed["a"])
        self.assertEqual((mapped["city_en"], mapped["place_name_normalized"]), ("Camden", "Camden, New Jersey"))

    def test_sensitive_records_are_listed_with_a_reason_each(self):
        cases = {
            "possible human remains": {"description": "Fringe of human hair"},
            "hair": {"objectName": "Hair Ornament"},
            "bone, animal not stated": {"objectName": "Awl", "material": "Bone"},
            "funerary or burial": {"locus": "Grave 12"},
            "sacred or ceremonial": {"objectName": "Mask"},
            "possibly ceremonial (pipe, rattle, dance, drum, effigy, bundle, wampum)": {"objectName": "Pipe"},
            "mound, possibly a burial": {"placeName": "United States of America,Ohio,Hopewell Mound"},
            "burial site on the reviewed list": {"placeName": "Panama,Sitio Conte"},
            penn.RESTRICTED_REASON: {"creditLine": "Loaned from an example project"},
        }
        for reason, fields in cases.items():
            with self.subTest(reason=reason):
                self.assertIn(reason, self.reasons(**fields))
        self.assertEqual(self.reasons(objectName="Awl", material="Caribou Bone"), [])
        self.assertEqual(self.reasons(placeName="Guatemala,Altar de Sacraficios", objectName="Bowl"), [])

    def test_maker_review_quotes_the_source_and_infers_nothing(self):
        maker = lambda **fields: self.rules.maker(source_row(**fields))  # noqa: E731
        self.assertEqual(maker(culture="Shoshone,White Manufacture"), {"field": "culture", "value": "Shoshone,White Manufacture"})
        self.assertEqual(maker(culture="Spanish (uncertain)")["field"], "culture")
        self.assertEqual(maker(placeName="Russia,Moscow"), {"field": "placeName", "value": "Russia,Moscow"})
        for fields in ({}, {"creator": "John Smith"}, {"culture": "African American"}, {"culture": "Metis"},
                       {"placeName": "Russia,Siberia"}, {"placeName": "United States of America,Pennsylvania"}):
            self.assertIsNone(maker(**fields), fields)

    def test_title_with_a_name_is_not_used(self):
        used = lambda title, **fields: self.rules.title_used(source_row(title=title, **fields))  # noqa: E731
        self.assertFalse(used("Jackson\\, Interpreter"))
        self.assertFalse(used("Doll by Example", creator="Mary Example"))
        self.assertTrue(used("Storage Jar", creator="Mary Example"))

    def test_csv_only_map_and_the_files_of_each_section(self):
        rows = {f"{URL}{n}": source_row(curatorialSection="American", **{"Record URL": f"{URL}{n}"}, **fields)
                for n, fields in enumerate((
                    {"objectName": "Basket"}, {"objectName": "Mask"}, {"objectName": "Cup", "culture": "Americana"},
                    {"objectName": "Bowl", "title": "Angelito", "placeName": "United States of America,Alaska,Some Person's Farm"}))}
        with patch.object(penn, "read_countries", return_value=dict(self.countries)), patch.object(penn, "exact_places", return_value={}):
            report, files = penn.map_sample(rows, list(rows), {}, Path("."), penn.AMERICAN, True)
        self.assertTrue(all(name.startswith("penn_american_") for name in files))
        records = files["penn_american_objects.json"]
        self.assertEqual([r["title"] for r in records], ["Basket", "Mask", "Bowl"])  # only a museum notice holds a record
        self.assertIsNone(records[0]["country_en"])  # no place text: unlocated, not dropped
        self.assertNotIn("Person", records[2]["geocoding_notes"])
        self.assertEqual((report["records_held_for_review"], report["makers_to_review"], report["titles_not_used"]), (0, 1, 1))

    def test_sections_are_apart_and_the_default_is_unchanged(self):
        self.assertEqual(penn.GROUPS["african-oceanian"].sections, {"African", "Oceanian"})
        self.assertEqual(penn.AFRICAN_OCEANIAN.file("details.jsonl"), "penn_details.jsonl")
        self.assertEqual(penn.AMERICAN.file("details.jsonl"), "penn_american_details.jsonl")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "records.csv"
            with path.open("w", newline="") as file:
                writer = csv.DictWriter(file, sorted(penn.CSV_REQUIRED))
                writer.writeheader()
                writer.writerow(source_row())
                writer.writerow(source_row(curatorialSection="American", **{"Record URL": URL + "4"}))
            self.assertEqual(list(penn.phase_rows(path)), [URL])
            self.assertEqual(list(penn.phase_rows(path, penn.AMERICAN.sections)), [URL + "4"])

    def test_page_text_about_repatriation_is_a_reason_only_when_asked(self):
        page = PAGE.format(notice="", description="Returned under NAGPRA")
        self.assertEqual(penn.parse_page(page)["review_reasons"], [])
        found = penn.parse_page(page, {penn.RESTRICTED_REASON: penn.RESTRICTED})
        self.assertEqual(found["review_reasons"], [penn.RESTRICTED_REASON])


if __name__ == "__main__":
    unittest.main()
