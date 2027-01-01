import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile

from sources import scrape_joconde as joconde
from sources.import_joconde import date_range, fitting_credit, shown_image, use_known_point


COUNTRY_INFO = "\n".join("\t".join([code, iso3, "", "", name, "", "", "", continent, *[""] * 7, gid]) for code, iso3, name, continent, gid in [
    ("CN", "CHN", "China", "AS", "1814991"), ("FR", "FRA", "France", "EU", "3017382"), ("SN", "SEN", "Senegal", "AF", "2245662"),
    ("MQ", "MTQ", "Martinique", "NA", "3570311"), ("ML", "MLI", "Mali", "AF", "2453866"), ("EG", "EGY", "Egypt", "AF", "357994"),
    ("GL", "GRL", "Greenland", "NA", "3425505"), ("DK", "DNK", "Denmark", "EU", "2623032"), ("PS", "PSE", "Palestine", "AS", "6254930"),
])
LABELS = {"features": [{"properties": {"id": i, "name": n}} for i, n in [
    ("CHN", "China"), ("FRA", "France"), ("SEN", "Senegal"), ("MLI", "Mali"), ("EGY", "Egypt"), ("GRL", "Greenland"),
    ("DNK", "Denmark"), ("PSX", "Palestine")]]}
TABLE = {
    "countries": {"China": ["Chine"], "France": ["France"], "Senegal": ["Sénégal"], "Martinique": ["Martinique"], "Mali": ["Mali"],
                  "Egypt": ["Egypte"], "Korea": ["Corée"], "Greenland": ["Groenland"], "Denmark": ["Danemark"], "Palestine": ["Palestine"]},
    "former": {"Soudan français": {"country": "Mali"}},
    "inside": {"France": ["Paris"]},
    "broad": {"Asia": ["Asie"], "Africa": ["Afrique"], "Upper Congo": ["Congo"], "Europe": ["Europe"]},
    "territorial_review": ["Palestine", "Jérusalem"],
    "places": {"Egypt: Thèbes": {"id": "50", "label": "Luxor", "historical_name": "Thebes"},
               "China: Sichuan": {"id": "20"}},
    "recognised": ["El Amra"], "not_matches": ["China: Tianlongshan"],
}


def gaz(gid, name, lat, lon, cls, code, cc, admin1="", alt="", pop=0):
    return "\t".join(map(str, [gid, name, name, alt, lat, lon, cls, code, cc, "", admin1, "", "", "", pop, "", "", "", ""]))


GAZETTEER = "\n".join([
    gaz(1814991, "China", 35, 105, "A", "PCLI", "CN"), gaz(2245662, "Senegal", 14.5, -14.25, "A", "PCLI", "SN"),
    gaz(357994, "Egypt", 27, 30, "A", "PCLI", "EG"), gaz(3425505, "Greenland", 72, -40, "A", "PCLD", "GL"),
    gaz(10, "Jingdezhen", 29.3, 117.2, "P", "PPLA2", "CN", "03"),
    gaz(11, "Guangzhou", 23.1, 113.2, "P", "PPLA", "CN", "30", "Canton"),
    gaz(20, "Sichuan", 30.5, 102.5, "A", "ADM1", "CN", "32"), gaz(21, "Sichuan", 40, 80, "P", "PPL", "CN", "13"),
    gaz(22, "Mianzhou", 27.4, 114.7, "P", "PPL", "CN", "03"),
    gaz(23, "Tianlongshan", 27.6, 111.3, "P", "PPL", "CN", "11"),
    gaz(30, "Dakar", 14.7, -17.4, "P", "PPLC", "SN", "01"), gaz(31, "Dakar Department", 14.7, -17.45, "A", "ADM2", "SN", "01", "Dakar"),
    gaz(32, "Vélingara", 13.2, -14.1, "P", "PPL", "SN", "11"), gaz(33, "Vélingara", 14.1, -16.5, "P", "PPL", "SN", "09"),
    gaz(34, "Gorée", 14.67, -17.4, "P", "PPL", "SN", "01"),
    gaz(50, "Luxor", 25.7, 32.65, "P", "PPLA", "EG", "28"),
]) + "\n"


def row(ref="M0001000001", museum="M0001", **fields):
    return {"Reference": ref, "Domaine": "ethnologie;Afrique", "Presence_image": "oui", "Numero_inventaire": "12.3 (Collection Dupont) ; X 9",
            "Nom_officiel_musee": "musée des beaux-arts", "Code_Museofile": museum, "Ville": "Dijon", "coordonnees": "47.32, 5.04", **fields}


class JocondeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.gazetteer = Path(cls.tmp.name)
        (cls.gazetteer / "countryInfo.txt").write_text(COUNTRY_INFO + "\n", encoding="utf-8")
        (cls.gazetteer / "allcountries").mkdir()
        with ZipFile(cls.gazetteer / "allcountries" / "allCountries.zip", "w") as archive:
            archive.writestr("allCountries.txt", GAZETTEER)
        table, labels = cls.gazetteer / "table.json", cls.gazetteer / "labels.json"
        table.write_text(json.dumps(TABLE), encoding="utf-8")
        labels.write_text(json.dumps(LABELS), encoding="utf-8")
        cls.names = joconde.Names(cls.gazetteer, table, labels)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def map(self, *rows, louvre=None):
        return joconde.map_rows({r["Reference"]: r for r in rows}, self.names, self.gazetteer, louvre)

    def one(self, **fields):
        out, _, _, _ = self.map(row(**fields))
        self.assertEqual(len(out["objects"]), 1, {k: v for k, v in out.items() if v})
        return out["objects"][0]

    def made(self, value):
        return self.one(Lieu_de_creation_utilisation=value)


class ScopeTest(unittest.TestCase):
    def test_domains(self):
        self.assertTrue(joconde.in_scope("archéologie;égyptien"))
        self.assertTrue(joconde.in_scope("art de l’Islam"))
        self.assertTrue(joconde.in_scope("céramique;chine (domaine)"))
        self.assertFalse(joconde.in_scope("mémoire de l'esclavage;dessin"))
        self.assertFalse(joconde.in_scope("archéologie;chypriote"))

    def test_csv_and_cache(self):
        header = ["Reference", "Domaine", "Presence_image", "Lieu_de_creation_utilisation", "Decouverte_collecte",
                  "Numero_inventaire", "Nom_officiel_musee", "Code_Museofile", "Ville"]
        text = "|".join(header) + '\n"1"|"dessin;Asie"|"oui"|"Chine\n (lieu)"|""|"a|b"|"m"|"M1"|"Paris"\n'
        rows = list(joconde.read_csv(io.StringIO(text)))
        self.assertEqual((rows[0]["Numero_inventaire"], rows[0]["Lieu_de_creation_utilisation"]), ("a|b", "Chine\n (lieu)"))
        with self.assertRaises(ValueError):
            list(joconde.read_csv(io.StringIO("|".join(header) + '\n"1"|"dessin"\n')))
        with self.assertRaises(ValueError):
            list(joconde.read_csv(io.StringIO("Reference|Titre\n")))

    def test_record_link(self):
        self.assertEqual(joconde.record_link("0887008.R03.S1"), "https://pop.culture.gouv.fr/notice/joconde/0887008.R03.S1")


class OriginTest(JocondeTest):
    def test_settlement_keeps_the_raw_name(self):
        record = self.made("Asie, Chine, Canton (lieu d’exécution)")
        self.assertEqual(record["place_name"], "Asie, Chine, Canton (lieu d’exécution)")
        self.assertEqual((record["country_en"], record["city_en"], record["latitude"]), ("China", "Guangzhou", 23.1))
        self.assertIsNone(record["img_url"])

    def test_use_alone_is_an_origin_and_collecting_alone_is_not(self):
        self.assertEqual(self.made("Chine,Canton (lieu d'utilisation)")["city_en"], "Guangzhou")
        record = self.one(Decouverte_collecte="Sénégal (lieu de collecte)")
        self.assertEqual((record["country_en"], record["latitude"], record["place_name"]),
                         (None, None, "Sénégal (lieu de collecte)"))

    def test_made_and_found_in_different_countries(self):
        record = self.one(Lieu_de_creation_utilisation="Egypte (lieu de création)", Decouverte_collecte="Sénégal (lieu de découverte)")
        self.assertEqual(record["country_en"], "Egypt")

    def test_place_of_use_in_europe_is_ignored(self):
        record = self.made("Chine, Jingdezhen (lieu de fabrication),Europe (?, lieu d'utilisation)")
        self.assertEqual(record["city_en"], "Jingdezhen")

    def test_two_paths_under_one_qualifier(self):
        record = self.made("Chine,Jingdezhen,Chine,Canton")
        self.assertEqual((record["_place_level"], record["country_en"], record["geocoding_status"]), ("country", "China", "ambiguous"))

    def test_bare_qualifier_inside_the_path(self):
        self.assertEqual(self.made("Afrique,Sénégal,lieu de création,Dakar,Gorée")["city_en"], "Gorée")

    def test_district_and_town_of_one_name(self):
        self.assertEqual(self.made("Sénégal,Dakar (lieu de création)")["city_en"], "Dakar")

    def test_homonyms_are_flagged_and_keep_the_country(self):
        out = self.map(row(Lieu_de_creation_utilisation="Sénégal,Vélingara (lieu de création)"))[0]
        self.assertEqual(out["objects"][0]["_place_level"], "country")
        self.assertEqual(len(out["flagged"][0]["candidates"]), 2)

    def test_village_in_another_province_is_not_matched(self):
        record = self.made("Chine,Sichuan,Mianzhou")
        self.assertEqual((record["_place_level"], record["place_name_normalized"]), ("region", "Sichuan"))
        self.assertIsNone(record["city_en"])

    def test_not_matches(self):
        self.assertEqual(self.made("Chine,Tianlongshan (lieu de création)")["_place_level"], "country")

    def test_several_countries_and_wide_regions_have_no_point(self):
        for value in ("Afrique,Sénégal,lieu de création,Mali", "Afrique, Congo (lieu de création)"):
            record = self.made(value)
            self.assertEqual((record["country_en"], record["latitude"], record["geocoding_status"]), (None, None, "ambiguous"))

    def test_uncertain_place_is_marked(self):
        record = self.made("Chine,Canton (?, lieu de création)")
        self.assertEqual((record["country_en"], record["place_name_normalized"], record["latitude"]), ("China", "Guangzhou?", 23.1))

    def test_undivided_korea(self):
        record = self.made("Asie,Corée (lieu de création)")
        self.assertEqual((record["country_en"], record["latitude"], record["geocoding_status"]), ("Korea", 38.62545, "ok"))

    def test_school_is_never_an_origin(self):
        record = self.one(Ecole_pays="Chine")
        self.assertEqual((record["country_en"], record["place_name"]), (None, None))

    def test_present_day_and_historical_name(self):
        record = self.made("Egypte,Thèbes (lieu de création)")
        self.assertEqual((record["city_en"], record["historical_name"]), ("Luxor", "Thebes"))
        self.assertIsNone(self.made("Soudan français (lieu de création)")["historical_name"])

    def test_europe_and_territorial_names_are_held(self):
        out = self.map(row("1", Lieu_de_creation_utilisation="France,Paris (lieu d'édition)"),
                       row("2", Lieu_de_creation_utilisation="Asie, Palestine (lieu de création)"),
                       row("3", Ecole_pays="France", Lieu_de_creation_utilisation="Sénégal (lieu de création)"))[0]
        self.assertEqual([r["reason"] for r in out["review_european"]], ["origin in Europe", "European school"])
        self.assertEqual(out["review_origin"][0]["reason"], "existing Palestine/Israel rules")
        self.assertEqual(out["objects"], [])

    def test_overseas_territory(self):
        self.assertEqual(self.made("France, Martinique (lieu de création)")["country_en"], "Martinique")
        out = self.map(row(Ville="Fort-de-France", Lieu_de_creation_utilisation="France, Martinique (lieu de création)"))[0]
        self.assertEqual((out["objects"], len(out["in_situ"])), ([], 1))

    def test_two_fields(self):
        record = self.one(Lieu_de_creation_utilisation="Egypte (lieu de création)", Decouverte_collecte="Egypte ; (Thèbes, lieu de découverte)")
        self.assertEqual((record["city_en"], record["place_name"]), ("Luxor", "Egypte ; (Thèbes, lieu de découverte)"))
        out = self.map(row(Lieu_de_creation_utilisation="Chine (lieu de création)", Decouverte_collecte="Egypte (lieu de découverte)"))[0]
        self.assertEqual((out["objects"][0]["country_en"], out["objects"][0]["place_name"]), ("China", "Chine (lieu de création)"))


class PeopleTest(JocondeTest):
    def test_discoverer_is_cut(self):
        record = self.one(Decouverte_collecte="Egypte ; Thèbes (lieu de découverte) ; fouilles ; (1896, date de découverte) ; (EXEMPLE Jean (dit), découvreur)")
        self.assertEqual(record["place_name"], "Egypte ; Thèbes (lieu de découverte) ; fouilles ; (1896, date de découverte)")

    def test_unrecognised_text_is_withheld(self):
        for value in ("Exemple Jean", "1871 ; Exemple Jean", "Capitaine Exemple"):
            out = self.map(row(Decouverte_collecte=value))[0]
            self.assertNotIn("Exemple", json.dumps(out["objects"], ensure_ascii=False))
            self.assertTrue(out["review_names"][0]["place_text_withheld"])
        record = self.one(Decouverte_collecte="Sénégal ; Exemple Jean")
        self.assertEqual((record["place_name"], record["country_en"]), ("Sénégal", "Senegal"))

    def test_places_without_a_qualifier_are_kept(self):
        self.assertEqual(self.one(Decouverte_collecte="Egypte ; El Amra ; nécropole")["place_name"], "Egypte ; El Amra ; nécropole")
        self.assertEqual(self.one(Decouverte_collecte="Sénégal ; Gorée")["city_en"], "Gorée")

    def test_known_name_is_cut_from_the_creation_field(self):
        record = self.one(Lieu_de_creation_utilisation="Sénégal,Exemple Jean", Ancienne_appartenance="Exemple Jean")
        self.assertEqual(record["place_name"], "Sénégal")

    def test_source_title_is_kept_and_the_type_replaces_one_naming_a_person(self):
        self.assertEqual(self.one(Titre="Femme marocaine", Denomination="photographie")["title"], "Femme marocaine")
        self.assertEqual(self.one(Titre="", Denomination="pion (élément);jeu d'échecs")["title"], "pion (élément), jeu d'échecs")
        self.assertEqual(self.one(Titre="Portrait de Jean Exemple", Ancienne_appartenance="Exemple Jean",
                                  Denomination="photographie")["title"], "photographie")

    def test_owner_author_and_title_are_not_mapped(self):
        out = self.map(row(Auteur="Exemple Jean", Ancienne_appartenance="Modèle Anne", Titre="Portrait de Jean Exemple"))[0]
        text = json.dumps(out["objects"], ensure_ascii=False)
        for name in ("Exemple", "Modèle", "Dupont"):
            self.assertNotIn(name, text)
        self.assertEqual(out["review_names"][0]["title_may_name_a_person"], "Portrait de Jean Exemple")
        self.assertEqual(out["objects"][0]["inventory_number"], "12.3")


class ReviewTest(JocondeTest):
    def test_louvre(self):
        out, stats, _, _ = self.map(row("1", museum="M5031"),
                                    row("2", Numero_inventaire="E 123 ; D.1", Statut_juridique="propriété de l'Etat;musée du Louvre"),
                                    row("3", Numero_inventaire="E 123"), louvre={"E123": ["https://collections.louvre.fr/x"]})
        self.assertEqual(stats["left out: musée du Louvre"], 1)
        self.assertEqual([r["reference"] for r in out["louvre_overlap"]], ["2"])
        self.assertEqual(out["louvre_overlap"][0]["same_number_in_louvre_index"], ["https://collections.louvre.fr/x"])
        self.assertEqual([r["review_status"] for r in out["objects"]], ["pending", "pending"])
        self.assertIn("Louvre deposit", out["objects"][0]["geocoding_notes"])
        self.assertNotIn("Louvre", out["objects"][1]["geocoding_notes"])

    def test_museum_names(self):
        found = joconde.museums([row("1"), row("2", museum="M2", Ville="Lyon"),
                                 row("3", museum="M3", Nom_officiel_musee="musée Bargoin", Ville="Clermont-Ferrand")])
        self.assertEqual([m["institution_name"] for m in found.values()],
                         ["Musée des beaux-arts, Dijon", "Musée des beaux-arts, Lyon", "Musée Bargoin"])
        self.assertEqual(found["M3"]["institution_place"], "Clermont-Ferrand, France")


PAGE = """<h1>Vase</h1><img src="/_next/image?url=https%3A%2F%2Fhost.example%2Fjoconde%2FM1%2Fa%20b.jpg&amp;w=640&amp;q=75">
<img src="/_next/image?url=https%3A%2F%2Fhost.example%2Fjoconde%2FM1%2Fa%20b.jpg&amp;w=1080&amp;q=75">
<img src="/_next/image?url=https%3A%2F%2Fhost.example%2Fjoconde%2FM2%2Fother.jpg&amp;w=640&amp;q=75"><img src="/logo.svg">
<div>Référence de la notice</div><div>M1</div><h3>Crédits photographiques</h3><p>© Mus&eacute;e X</p>"""


class Response(io.BytesIO):
    headers = {}


class Opener:
    def __init__(self, *answers):
        self.answers, self.calls = list(answers), 0

    def open(self, request, timeout):
        self.calls += 1
        answer = self.answers.pop(0)
        if isinstance(answer, int):
            raise HTTPError(request.full_url, answer, "", {}, io.BytesIO(b""))
        if isinstance(answer, Exception):
            raise answer
        return Response(answer.encode())


class FetchTest(unittest.TestCase):
    def client(self, *answers):
        self.sleeps = []
        return joconde.Client(Opener(*answers), self.sleeps.append)

    def test_page(self):
        self.assertEqual(joconde.parse_page(PAGE, "M1"), {"credit": "© Musée X", "images": ["https://host.example/joconde/M1/a b.jpg"]})
        with self.assertRaises(joconde.SkipPage):
            joconde.parse_page(PAGE, "M9")

    def test_rights(self):
        kind = lambda *a: joconde.rights_class(*a)[0]
        self.assertEqual(kind("CC0 Paris Musées / Musée Cernuschi"), "open")
        self.assertEqual(kind("© Example, Licence Ouverte/Etalab"), "open")
        self.assertEqual(kind("CC0 Paris Musées;© Photographer"), "restricted")
        self.assertEqual(kind("CC BY-NC-SA 4.0 Museum"), "restricted")
        self.assertEqual(kind("© Example - utilisation soumise à autorisation"), "restricted")
        self.assertEqual(joconde.rights_class("© Example"), ("restricted", "© notice without conditions"))
        self.assertEqual(kind("Musée départemental, Nice"), "nothing stated")
        self.assertEqual(kind(None), "nothing stated")
        self.assertEqual(kind("CC0 Museum", True), "restricted")

    def test_refusals_stop_at_once(self):
        for answer in (403, 429, "<title>Just a moment...</title>"):
            client = self.client(answer, PAGE)
            with self.assertRaises(joconde.StopFetch):
                client.get("https://example.org/")
            self.assertEqual(client.opener.calls, 1)

    def test_errors_are_retried_with_waits(self):
        client = self.client(503, TimeoutError(), PAGE)
        self.assertEqual(client.get("https://example.org/")[0], 200)
        self.assertEqual([s for s in self.sleeps if s >= 5], [5, 15])
        self.assertEqual(sum(0 < s <= 1 for s in self.sleeps), 2)     # and never faster than one a second

    def run_fetch(self, path, refs, get):
        with redirect_stdout(io.StringIO()):
            joconde.fetch(refs, path, type("C", (), {"get": staticmethod(get)}))

    def test_resume_and_skips(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "pages.jsonl"
            path.write_text('{"reference": "M1", "status": 200}\n{"reference": "M2", "sta', encoding="utf-8")
            seen = []

            def get(url):
                seen.append(url)
                return 200, PAGE.replace("M1", url.rsplit("/", 1)[1]) if not url.endswith("M3") else "<p>odd</p>"
            self.run_fetch(path, ["M1", "M2", "M3", "M4"], get)
            self.assertEqual([url[-2:] for url in seen], ["M2", "M3", "M4"])
            self.assertEqual(sorted(joconde.read_cache(path)), ["M1", "M2", "M4"])
            seen.clear()
            with self.assertRaises(joconde.StopFetch):
                self.run_fetch(path, [f"N{i}" for i in range(9)], lambda url: seen.append(url) or (200, "<p>odd</p>"))
            self.assertEqual(len(seen), joconde.MAX_SKIPS_IN_A_ROW)

    def test_pilot_is_fixed_and_leaves_the_louvre_out(self):
        rows = {str(i): row(str(i), museum="M5031" if i % 2 else f"M{i % 60}", Presence_image="oui" if i % 3 else "non") for i in range(2000)}
        first = joconde.pilot(rows)
        self.assertEqual((first, len(first)), (joconde.pilot(dict(reversed(rows.items()))), joconde.PILOT_SIZE))
        self.assertFalse([r for r in first if rows[r]["Code_Museofile"] == "M5031" or rows[r]["Presence_image"] != "oui"])
        self.assertGreaterEqual(len({rows[r]["Code_Museofile"] for r in joconde.sample_20(first, rows)}), 10)


class TableTest(unittest.TestCase):
    """The checked-in joconde_places.json."""

    def test_country_spellings_are_the_ones_in_use(self):
        table = json.loads(joconde.PLACES_FILE.read_text(encoding="utf-8"))
        labels = {f["properties"]["name"] for f in json.loads(joconde.LABELS_FILE.read_text(encoding="utf-8"))["features"]}
        used = {*table["countries"], *table["inside"], *(e["country"] for e in table["former"].values()),
                *(place.split(": ")[0] for place in [*table["places"], *table["not_matches"]])}
        self.assertEqual(used - labels - set(joconde.EXTRA_CODES) - {"Korea"}, set())


class ImportTest(unittest.TestCase):
    def test_dates(self):
        for text, expected in {
            "1907": (1907, 1907, "exact"), "1990 vers": (1990, 1990, "circa"), "19e siècle": (1801, 1900, "range"),
            "4e quart 19e siècle;1er quart 20e siècle": (1876, 1925, "range"), "1ère moitié 20e siècle": (1901, 1950, "range"),
            "2e millénaire av JC": (-2000, -1001, "range"), "Nouvel Empire": (None, None, "unknown"), None: (None, None, "unknown"),
        }.items():
            self.assertEqual(date_range(text), expected, text)

    def test_long_credit_keeps_whole_parts(self):
        self.assertEqual(fitting_credit("Museum;CC0 Museum;Museum", 20), "CC0 Museum; Museum")
        self.assertEqual(fitting_credit("© Museum"), "© Museum")

    def test_images(self):
        page = {"reference": "1", "credit": "© Musée Exemple, Licence Ouverte", "images": ["https://example.org/a.jpg"]}
        self.assertEqual(shown_image(page, False, {}), ("https://example.org/a.jpg", "© Musée Exemple, Licence Ouverte"))
        self.assertEqual(shown_image({**page, "credit": "© Musée Exemple"}, False, {}), (None, "© Musée Exemple"))
        self.assertEqual(shown_image({**page, "credit": None}, False, {}), (None, None))
        self.assertEqual(shown_image(page, True, {}), (None, None))
        self.assertEqual(shown_image({**page, "credit": "© X - utilisation soumise à autorisation"}, False, {}), (None, None))
        paris = {**page, "credit": "CC0 Paris Musées", "images": ["https://example.org/iiif/1/manifest", "https://example.org/t.jpg"]}
        self.assertEqual(shown_image(paris, False, {"1": "https://example.org/full.jpg"})[0], "https://example.org/full.jpg")
        self.assertEqual(shown_image(paris, False, {})[0], "https://example.org/t.jpg")

    def test_known_points(self):
        points = {("Japan", "Japan"): (36.5, 139.2), ("Arita", "Japan"): (33.2, 129.9)}
        far = {"place_name_normalized": "Japan?", "country_en": "Japan", "city_en": None, "latitude": 35.0, "longitude": 135.0}
        self.assertTrue(use_known_point(far, points))
        self.assertEqual(far["latitude"], 36.5)
        homonym = {"place_name_normalized": "Arita", "country_en": "Japan", "city_en": "Arita", "latitude": 34.1, "longitude": 135.1}
        self.assertFalse(use_known_point(homonym, points))


if __name__ == "__main__":
    unittest.main()
